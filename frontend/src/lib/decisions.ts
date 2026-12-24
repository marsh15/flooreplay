import { decisionWorkspace } from '@/lib/decision-workspace'
import type { components } from '@/lib/generated-api'
import { ApiError, apiRequest } from '@/lib/http'
import type {
  AdoptPolicyBody,
  DecisionRecord,
  DecisionTimeline,
  DecisionView,
  ImportPreview,
  ImportPreviewInput,
  ImportPublishResult,
  OrdersResponse,
  PolicyDiffResponse,
  PolicyList,
  RecordDecisionBody,
  RegressionRun,
  ReviewAction,
  ReviewItem,
  ReviewItemsResponse,
  StartRegressionRunBody,
  TimelineCursor,
} from '@/lib/decisions-types'

/**
 * Every call the order decision screens make goes through this module. It speaks the backend's
 * own contract (see `generated-api.ts`) and hands the pages the shapes they render, so a
 * contract change is fixed here and nowhere else.
 */
type Schemas = components['schemas']

const base = '/decisions'
const pathId = (value: string) => encodeURIComponent(value)

/**
 * `/decisions<path>?workspace_id=…&<extra>`: every route is scoped to one workspace. An operation
 * with several requests reads the workspace once and passes it on, because the person can switch
 * workspace between them.
 */
function scoped(
  path: string,
  extra: Record<string, string | undefined> = {},
  workspace = decisionWorkspace.get(),
): string {
  const query = new URLSearchParams({ workspace_id: workspace })
  for (const [key, value] of Object.entries(extra)) if (value) query.set(key, value)
  return `${base}${path}?${query.toString()}`
}

function post<T>(path: string, body: unknown, workspace?: string): Promise<T> {
  return apiRequest<T>(scoped(path, {}, workspace), { method: 'POST', body: JSON.stringify(body) })
}

const NOT_RECORDED = 'Not recorded'

export async function listOrders(): Promise<OrdersResponse> {
  const raw = await apiRequest<Schemas['OrderList']>(scoped('/orders'))
  return {
    orders: raw.items.map((item) => ({
      order_id: item.order_id,
      buyer: item.buyer ?? NOT_RECORDED,
      style_id: item.style_id ?? NOT_RECORDED,
      ship_date: item.ship_date ?? NOT_RECORDED,
      total_qty: item.total_qty ?? null,
      latest: item.latest
        ? {
            evaluation_id: item.latest.evaluation_id,
            outcome: item.latest.outcome,
            gate_state: item.latest.gate_state,
            cutoff: item.latest.cutoff,
            policy_digest: item.latest.policy_digest,
            outdated: item.latest.outdated,
          }
        : null,
    })),
  }
}

export function getOrderDecision(
  orderId: string,
  options: { cutoff?: string; policy?: string; evaluation?: string; evidence?: string } = {},
): Promise<DecisionView> {
  return apiRequest(scoped(`/orders/${pathId(orderId)}`, options))
}

export function getOrderTimeline(
  orderId: string,
  policy?: string,
  before?: TimelineCursor | null,
): Promise<DecisionTimeline> {
  return apiRequest(
    scoped(`/orders/${pathId(orderId)}/timeline`, {
      policy,
      before: before?.known_at,
      before_id: before?.fact_id,
    }),
  )
}

export function recordDecision(orderId: string, body: RecordDecisionBody): Promise<DecisionRecord> {
  return post(`/orders/${pathId(orderId)}/records`, body)
}

/** States how much of a lot is usable despite a QC claim. */
export function resolveConflict(
  body: Schemas['ResolveRequest'],
): Promise<Schemas['ResolutionView']> {
  return post('/resolutions', body)
}

function rawPolicies(workspace?: string): Promise<Schemas['PolicyList']> {
  return apiRequest(scoped('/policies', {}, workspace))
}

export async function listPolicies(): Promise<PolicyList> {
  const raw = await rawPolicies()
  return {
    adopted: raw.adopted,
    policies: raw.items.map((item) => ({
      digest: item.policy_digest,
      label: item.label,
      engine_version: item.engine_version,
      created_at: item.created_at,
    })),
  }
}

function policyDocument(
  list: Schemas['PolicyList'],
  digest: string,
): Schemas['StoredPolicyView']['policy'] {
  const found = list.items.find((item) => item.policy_digest === digest)
  if (!found) throw new ApiError('POLICY_UNKNOWN', 'That policy is not in this workspace.', 404)
  return found.policy
}

export async function getPolicyDiff(
  baseDigest: string,
  candidateDigest: string,
): Promise<PolicyDiffResponse> {
  const workspace = decisionWorkspace.get()
  const list = await rawPolicies(workspace)
  const body: Schemas['PolicyDiffRequest'] = {
    baseline: policyDocument(list, baseDigest),
    candidate: policyDocument(list, candidateDigest),
  }
  return post<Schemas['PolicyDiffView']>('/policies/diff', body, workspace)
}

function readRun(raw: Schemas['RegressionRunView']): RegressionRun {
  return {
    id: raw.id,
    policy_digest: raw.candidate_policy_digest,
    baseline_digest: raw.baseline_policy_digest,
    suite_digest: raw.suite_digest,
    engine_version: raw.engine_version,
    complete: raw.complete,
    cases: raw.cases.map((item) => ({
      case_id: item.case_id,
      title: item.title,
      baseline: item.baseline.verdict ?? null,
      candidate: item.candidate.verdict ?? null,
      classification: item.classification,
    })),
  }
}

/** Runs the whole stored case suite under the adopted policy and the candidate. */
export async function startRegressionRun(body: StartRegressionRunBody): Promise<RegressionRun> {
  const workspace = decisionWorkspace.get()
  const list = await rawPolicies(workspace)
  const request: Schemas['RegressionRequest'] = {
    baseline: policyDocument(list, list.adopted),
    candidate: policyDocument(list, body.policy_digest),
  }
  return readRun(await post('/regression-runs', request, workspace))
}

export async function getRegressionRun(id: string): Promise<RegressionRun> {
  return readRun(await apiRequest(scoped(`/regression-runs/${pathId(id)}`)))
}

/** The newest stored run for a candidate, or null when nobody has run it yet. */
export async function latestRegressionRun(candidateDigest: string): Promise<RegressionRun | null> {
  const raw = await apiRequest<Schemas['RegressionRunList']>(
    scoped('/regression-runs', { candidate: candidateDigest }),
  )
  return raw.items.length ? readRun(raw.items[0]) : null
}

export async function adoptPolicy(body: AdoptPolicyBody): Promise<void> {
  await post(`/regression-runs/${pathId(body.run_id)}/adopt`, {
    acknowledgements: body.acknowledgements,
  } satisfies Schemas['AdoptRequest'])
}

const PENDING_STATES = new Set(['OPEN', 'ASSIGNED'])

/**
 * The backend queues one item per flagged field; the screen shows them together per source.
 * `sync` first queues evidence stored since the last visit. It is idempotent and needs a member.
 */
export async function listReviewItems({ sync }: { sync: boolean }): Promise<ReviewItemsResponse> {
  const workspace = decisionWorkspace.get()
  if (sync) await post('/review-items/sync', {}, workspace)
  const raw = await apiRequest<Schemas['ReviewItemList']>(scoped('/review-items', {}, workspace))
  const groups = new Map<string, ReviewItem>()
  for (const row of raw.items) {
    if (!PENDING_STATES.has(row.state)) continue
    const key = row.extraction_id ?? row.evaluation_id ?? row.id
    let item = groups.get(key)
    if (!item) {
      item = {
        id: key,
        kind: row.source_kind === 'EVALUATION' ? 'decision' : 'extraction',
        fields: [],
        created_at: row.created_at,
        assignee: row.assignee_id,
        ...(row.entity_key?.startsWith('order:')
          ? { order_id: row.entity_key.slice('order:'.length) }
          : {}),
      }
      groups.set(key, item)
    }
    item.fields.push({
      item_id: row.id,
      name: row.field,
      value: row.claimed_value,
      span: row.evidence_span,
      status: row.field_status,
      failed_checks: row.check_codes,
    })
  }
  return { items: [...groups.values()] }
}

async function postPerField(item: ReviewItem, action: string, body: object): Promise<void> {
  const workspace = decisionWorkspace.get()
  for (const field of item.fields)
    await post(`/review-items/${pathId(field.item_id)}/${action}`, body, workspace)
}

/** Applies one decision to every flagged field of a review item, one request per field. */
export function resolveReviewItem(
  item: ReviewItem,
  action: ReviewAction,
  reason: string,
): Promise<void> {
  return postPerField(item, action, { note: reason.trim() } satisfies Schemas['NoteRequest'])
}

export function assignReviewItem(item: ReviewItem, assignee: string): Promise<void> {
  return postPerField(item, 'assign', { assignee_id: assignee } satisfies Schemas['AssignRequest'])
}

async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000))
  return btoa(binary)
}

/**
 * A preview with everything publishing needs: the same bytes, settings and workspace, and one key
 * so that a retried publish cannot store the file twice.
 */
export interface PreparedImport {
  preview: ImportPreview
  workspace: string
  request: Omit<Schemas['PublishBody'], 'preview_digest' | 'idempotency_key'>
  idempotencyKey: string
}

export async function previewImport(input: ImportPreviewInput): Promise<PreparedImport> {
  const workspace = decisionWorkspace.get()
  const request: PreparedImport['request'] = {
    filename: input.file.name,
    profile: input.profile,
    column_mapping: input.column_mapping,
    as_of: input.as_of,
    timezone: 'Asia/Kolkata',
    units: input.units ?? {},
    coverage_qualities: input.coverage_qualities ?? null,
    content_base64: await toBase64(input.file),
  }
  const raw = await post<Schemas['PreviewView']>('/imports/preview', request, workspace)
  const coverage = raw.coverage as { profile: string; as_of: string; qualities: string[] } | null
  const preview: ImportPreview = {
    profile: raw.profile as ImportPreview['profile'],
    filename: raw.filename,
    raw_digest: raw.raw_digest,
    as_of: raw.as_of,
    facts: raw.facts as ImportPreview['facts'],
    notes: raw.pending_extraction.map((note) => ({
      note_id: note.note_id,
      lot_hint: note.lot_hint ?? null,
      text: note.text,
      note_digest: note.note_digest,
    })),
    problems: raw.problems,
    coverage: coverage
      ? {
          profile: coverage.profile as ImportPreview['profile'],
          as_of: coverage.as_of,
          qualities: [...coverage.qualities],
        }
      : null,
    status: raw.status,
    preview_digest: raw.preview_digest,
  }
  return { preview, workspace, request, idempotencyKey: crypto.randomUUID() }
}

export async function publishImport(prepared: PreparedImport): Promise<ImportPublishResult> {
  const body: Schemas['PublishBody'] = {
    ...prepared.request,
    preview_digest: prepared.preview.preview_digest,
    idempotency_key: prepared.idempotencyKey,
  }
  const raw = await post<Schemas['PublishView']>('/imports/publish', body, prepared.workspace)
  return {
    artifact_id: raw.artifact_id,
    facts_created: raw.fact_ids.length,
    repeated_qc: raw.repeated_qc,
    usable_from: raw.usable_from,
  }
}
