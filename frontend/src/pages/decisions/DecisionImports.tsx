import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { Limits, PageHeader, Section, StatusTag } from '@/components/board'
import { useAuth } from '@/components/Auth'
import { WorkspacePicker } from '@/components/decisions/WorkspacePicker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { previewImport, publishImport } from '@/lib/decisions'
import { refreshReplays } from '@/lib/decision-cache'
import { DEMO_WORKSPACE, useDecisionWorkspace } from '@/lib/decision-workspace'
import type { ImportPreview, ImportProfile, ImportPublishResult } from '@/lib/decisions-types'
import { ApiError } from '@/lib/http'
import { formatClock, formatInstant } from '@/lib/status'

const PREVIEW_ROWS = 100
/** Any quantity profile can carry its unit in a column instead of one unit for the whole file. */
const UNIT_FIELD = { key: 'unit', label: 'Unit' }

type MappingField = { key: string; label: string }
type ProfileConfig = {
  value: ImportProfile
  label: string
  required: MappingField[]
  optional: MappingField[]
  unitKeys: string[]
}

const PROFILES: ProfileConfig[] = [
  {
    value: 'erp-fabric-stock',
    label: 'ERP fabric stock',
    required: [
      { key: 'lot_id', label: 'Lot ID' },
      { key: 'qty', label: 'Quantity' },
      { key: 'fabric_quality', label: 'Fabric quality' },
      { key: 'colour', label: 'Colour' },
    ],
    optional: [
      { key: 'gsm', label: 'GSM' },
      { key: 'width_m', label: 'Width in metres' },
      { key: 'allocation_order_id', label: 'Allocation order ID' },
      { key: 'allocation_qty', label: 'Allocation quantity' },
      { key: 'allocation_quality', label: 'Allocation quality' },
      { key: 'allocation_colour', label: 'Allocation colour' },
    ],
    unitKeys: ['qty', 'allocation_qty'],
  },
  {
    value: 'sheet-trims-status',
    label: 'Trims status sheet',
    required: [
      { key: 'style_id', label: 'Style ID' },
      { key: 'trim_id', label: 'Trim ID' },
      { key: 'on_hand', label: 'On hand' },
      { key: 'supplier', label: 'Supplier' },
    ],
    optional: [
      { key: 'inbound_qty', label: 'Inbound quantity' },
      { key: 'eta', label: 'ETA' },
    ],
    unitKeys: ['on_hand', 'inbound_qty'],
  },
  {
    value: 'shift-capacity',
    label: 'Shift capacity',
    required: [
      { key: 'line_id', label: 'Line ID' },
      { key: 'date', label: 'Work date' },
      { key: 'available_minutes', label: 'Available minutes' },
    ],
    optional: [
      { key: 'efficiency_pct', label: 'Efficiency as a fraction, e.g. 0.62' },
      { key: 'commitment_order_id', label: 'Commitment order ID' },
      { key: 'committed_minutes', label: 'Committed minutes' },
    ],
    unitKeys: ['available_minutes', 'committed_minutes'],
  },
  {
    value: 'supplier-updates',
    label: 'Supplier updates',
    required: [
      { key: 'ref', label: 'Reference' },
      { key: 'qty', label: 'Quantity' },
      { key: 'fabric_quality', label: 'Fabric quality' },
      { key: 'colour', label: 'Colour' },
      { key: 'eta', label: 'ETA' },
      { key: 'supplier', label: 'Supplier' },
    ],
    optional: [
      { key: 'qc_issue', label: 'QC issue' },
      { key: 'qc_qty', label: 'QC quantity' },
      { key: 'lot_id', label: 'QC lot ID' },
    ],
    unitKeys: ['qty', 'qc_qty'],
  },
  {
    value: 'order-requests',
    label: 'Order request and BOM',
    required: [
      { key: 'order_id', label: 'Order ID' },
      { key: 'buyer', label: 'Buyer' },
      { key: 'style_id', label: 'Style ID' },
      { key: 'colours', label: 'Colours JSON' },
      { key: 'ship_date', label: 'Ship date' },
      { key: 'order_value_inr', label: 'Order value INR' },
      { key: 'partial_shipment_allowed', label: 'Partial shipment allowed' },
      { key: 'fabric_quality', label: 'Fabric quality' },
      { key: 'consumption_per_pc', label: 'Consumption per piece' },
      { key: 'sam_minutes', label: 'SAM minutes' },
    ],
    optional: [
      { key: 'consumption_unit', label: 'Consumption unit' },
      { key: 'trims', label: 'Trims JSON' },
    ],
    unitKeys: ['consumption_per_pc'],
  },
  {
    value: 'notes',
    label: 'Notes',
    required: [{ key: 'text', label: 'Note text' }],
    optional: [
      { key: 'note_id', label: 'Note ID' },
      { key: 'lot_hint', label: 'Lot hint' },
    ],
    unitKeys: [],
  },
]

function firstCsvRecord(text: string) {
  const source = text.replace(/^\uFEFF/, '')
  const cells: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    if (character === '"') {
      if (quoted && source[index + 1] === '"') {
        cell += '"'
        index += 1
      } else quoted = !quoted
    } else if (!quoted && character === ',') {
      cells.push(cell)
      cell = ''
    } else if (!quoted && (character === '\n' || character === '\r')) {
      cells.push(cell)
      return cells
    } else cell += character
  }
  cells.push(cell)
  return cells
}

function inputAsUtc(value: string) {
  if (!value) return ''
  const date = new Date(`${value}:00+05:30`)
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}

function failure(error: Error | null, fallback: string) {
  if (!error) return ''
  if (!(error instanceof ApiError)) return fallback
  return error.code === 'PRIVATE_IMPORT_REQUIRED'
    ? 'Imports require a private workspace. The public demo cannot save imported evidence.'
    : error.message
}

function publishedMessage({
  facts_created,
  repeated_qc,
  usable_from,
  artifact_id,
}: ImportPublishResult) {
  const parts = [`${facts_created} facts published`]
  if (facts_created) parts.push(`replays include them from ${formatClock(usable_from, true)} IST`)
  if (repeated_qc)
    parts.push(`${repeated_qc} quality results were already recorded and are not counted twice`)
  return `${parts.join(' · ')} · artifact ${artifact_id}`
}

function statusTone(status: ImportPreview['status']) {
  return status === 'READY' ? 'success' : 'danger'
}

export function DecisionImports() {
  const [profile, setProfile] = useState<ImportProfile>('erp-fabric-stock')
  // `headers` is null until the file's first record has been read.
  const [source, setSource] = useState<{ file: File; headers: string[] | null } | null>(null)
  const [unreadable, setUnreadable] = useState(false)
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const [asOf, setAsOf] = useState('')
  const [unit, setUnit] = useState('')
  const [coverageQualities, setCoverageQualities] = useState('')
  const { user } = useAuth()
  const workspace = useDecisionWorkspace()
  const client = useQueryClient()
  const previewMutation = useMutation({
    mutationFn: ({ input }: { input: Parameters<typeof previewImport>[0]; workspace: string }) =>
      previewImport(input),
  })
  const publishMutation = useMutation({
    mutationFn: publishImport,
    onSuccess: () => refreshReplays(client),
  })
  const config = PROFILES.find((item) => item.value === profile)!
  const headers = source?.headers ?? []
  const optionalFields = config.unitKeys.length ? [...config.optional, UNIT_FIELD] : config.optional
  const needsUnit = config.unitKeys.length > 0 && !mapping[UNIT_FIELD.key]
  const ready =
    source !== null &&
    inputAsUtc(asOf) !== '' &&
    config.required.every((field) => mapping[field.key]) &&
    (!needsUnit || unit !== '')
  // A preview belongs to the workspace it was made in and cannot be published into another.
  const prepared = previewMutation.data?.workspace === workspace ? previewMutation.data : undefined
  const preview = prepared?.preview
  const published = prepared ? publishMutation.data : undefined
  const previewError =
    previewMutation.variables?.workspace === workspace ? previewMutation.error : null
  const publishError =
    publishMutation.variables?.workspace === workspace ? publishMutation.error : null
  const message = unreadable
    ? 'The CSV file could not be read. Select it again.'
    : published
      ? publishedMessage(published)
      : failure(publishError, 'Publish failed. You can retry this preview safely.') ||
        failure(previewError, 'Import preview failed. Check the file and try again.')

  /** Every edit drops the preview. A request still running is detached, so its answer is ignored. */
  function invalidatePreview() {
    previewMutation.reset()
    publishMutation.reset()
  }

  function onPreview() {
    if (!source || !ready) return
    publishMutation.reset()
    const input = {
      file: source.file,
      profile,
      column_mapping: mapping,
      as_of: inputAsUtc(asOf),
      ...(needsUnit
        ? { units: Object.fromEntries(config.unitKeys.map((field) => [field, unit])) }
        : {}),
      ...(profile === 'erp-fabric-stock'
        ? {
            coverage_qualities: coverageQualities
              .split(',')
              .map((value) => value.trim())
              .filter(Boolean),
          }
        : {}),
    }
    previewMutation.mutate({ input, workspace })
  }

  async function onFileChange(file: File | null) {
    invalidatePreview()
    setSource(file && { file, headers: null })
    setUnreadable(false)
    setMapping({})
    if (!file) return
    try {
      const headers = firstCsvRecord(await file.text()).filter((header) => header.length > 0)
      setSource((current) => (current?.file === file ? { file, headers } : current))
    } catch {
      setSource((current) => {
        if (current?.file !== file) return current
        setUnreadable(true)
        return null
      })
    }
  }

  const publishing = publishMutation.isPending

  return (
    <div className="space-y-8">
      <PageHeader title="Decision imports">
        <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground">
          Preview file evidence with an explicit source profile, column mapping, units and IST as-of
          time before publishing.
        </p>
      </PageHeader>
      <WorkspacePicker />
      {!user || workspace === DEMO_WORKSPACE ? (
        <Limits tone="info" className="max-w-3xl">
          {user
            ? 'The public demo is read-only. Choose a private workspace before you fill in this form.'
            : 'Importing needs a private workspace. Sign in before you fill in this form.'}
        </Limits>
      ) : null}
      <Section
        title="Import source"
        detail="CSV evidence is previewed before it can become an immutable fact."
      >
        <div className="grid gap-4 md:grid-cols-2">
          <label className="space-y-1 text-sm font-medium">
            Source profile
            <select
              disabled={publishing}
              className="h-10 w-full rounded-sm border border-input bg-card px-3 focus-visible:outline-2"
              value={profile}
              onChange={(event) => {
                invalidatePreview()
                setProfile(event.currentTarget.value as ImportProfile)
                setMapping({})
              }}
            >
              {PROFILES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <div className="space-y-1">
            <label className="block space-y-1 text-sm font-medium">
              CSV file
              <Input
                type="file"
                className="cursor-pointer py-1.5 file:mr-3 file:cursor-pointer file:rounded-sm file:bg-secondary file:px-3 file:font-semibold file:text-foreground hover:file:bg-muted"
                accept=".csv,text/csv"
                disabled={publishing}
                // A browser reports no change when the same path is picked again after an edit.
                onClick={(event) => {
                  event.currentTarget.value = ''
                }}
                onChange={(event) => void onFileChange(event.currentTarget.files?.[0] ?? null)}
              />
            </label>
            {source ? (
              <p className="text-xs wrap-anywhere text-muted-foreground">
                Using {source.file.name}
              </p>
            ) : null}
          </div>
          <label className="space-y-1 text-sm font-medium">
            As of (IST)
            <Input
              type="datetime-local"
              value={asOf}
              disabled={publishing}
              onChange={(event) => {
                invalidatePreview()
                setAsOf(event.currentTarget.value)
              }}
            />
          </label>
          {needsUnit ? (
            <label className="space-y-1 text-sm font-medium">
              Quantity unit
              <select
                disabled={publishing}
                className="h-10 w-full rounded-sm border border-input bg-card px-3 focus-visible:outline-2"
                value={unit}
                onChange={(event) => {
                  invalidatePreview()
                  setUnit(event.currentTarget.value)
                }}
              >
                <option value="">Choose a unit</option>
                <option value="kg">kg</option>
                <option value="m">m</option>
                <option value="pcs">pcs</option>
                <option value="minutes">minutes</option>
              </select>
            </label>
          ) : null}
          {profile === 'erp-fabric-stock' ? (
            <label className="space-y-1 text-sm font-medium md:col-span-2">
              Covered fabric qualities
              <Input
                value={coverageQualities}
                disabled={publishing}
                placeholder="SJ180, SJ200"
                onChange={(event) => {
                  invalidatePreview()
                  setCoverageQualities(event.currentTarget.value)
                }}
              />
            </label>
          ) : null}
        </div>
        <div className="mt-5 border-t border-border pt-4">
          <h2 className="text-base font-semibold">Column mapping</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Choose a source column for each required field. Columns are never guessed.
          </p>
          <div className="mt-1 grid gap-x-4 md:grid-cols-2">
            {[...config.required, ...optionalFields].map((field) => (
              <label key={field.key} className="mt-3 block space-y-1 text-sm font-medium">
                {field.label} column{' '}
                {config.required.some((required) => required.key === field.key)
                  ? '(required)'
                  : '(optional)'}
                <select
                  aria-label={`${field.label} column`}
                  disabled={publishing}
                  className="h-10 w-full rounded-sm border border-input bg-card px-3 focus-visible:outline-2"
                  value={mapping[field.key] ?? ''}
                  onChange={(event) => {
                    const value = event.currentTarget.value
                    invalidatePreview()
                    setMapping((current) => {
                      const next = { ...current }
                      if (value) next[field.key] = value
                      else delete next[field.key]
                      return next
                    })
                  }}
                >
                  <option value="">Not mapped</option>
                  {headers.map((header) => (
                    <option
                      key={header}
                      value={header}
                      disabled={Object.entries(mapping).some(
                        ([key, value]) => key !== field.key && value === header,
                      )}
                    >
                      {header}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </div>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button onClick={onPreview} disabled={publishing || !ready || previewMutation.isPending}>
            {previewMutation.isPending ? 'Previewing…' : 'Preview import'}
          </Button>
          <Button
            variant="secondary"
            onClick={() => prepared && publishMutation.mutate(prepared)}
            disabled={preview?.status !== 'READY' || publishing || published !== undefined}
          >
            {publishing ? 'Publishing…' : 'Publish import'}
          </Button>
        </div>
      </Section>
      {message ? (
        <p role="status" className="rounded-sm border border-border bg-card p-3 text-sm">
          {message}
        </p>
      ) : null}
      {preview ? (
        <Section
          title="Preview result"
          detail={`File ${preview.filename} · as of ${formatInstant(preview.as_of)}`}
        >
          <div className="flex flex-wrap items-center gap-3">
            <StatusTag tone={statusTone(preview.status)}>{preview.status}</StatusTag>
            <span className="min-w-0 font-mono text-xs break-all">
              Digest {preview.preview_digest}
            </span>
          </div>
          {[
            ['problems', preview.problems.length] as const,
            ['facts', preview.facts.length] as const,
            ['notes', preview.notes.length] as const,
          ].map(([name, count]) =>
            count > PREVIEW_ROWS ? (
              <p key={name} className="text-sm text-muted-foreground">
                Showing the first {PREVIEW_ROWS} of {count} {name}.
              </p>
            ) : null,
          )}
          {preview.problems.length ? (
            <Limits tone="danger">
              <ul className="list-disc space-y-1 pl-5">
                {preview.problems.slice(0, PREVIEW_ROWS).map((problem, index) => (
                  <li key={`${problem.row}:${problem.field}:${index}`}>
                    Row {problem.row} · {problem.field}: {problem.message}
                  </li>
                ))}
              </ul>
            </Limits>
          ) : null}
          {preview.facts.length ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Entity</TableHead>
                  <TableHead>Fact kind</TableHead>
                  <TableHead>Valid from</TableHead>
                  <TableHead>Payload</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {preview.facts.slice(0, PREVIEW_ROWS).map((fact) => (
                  <TableRow key={fact.id}>
                    <TableCell className="font-mono text-xs">{fact.entity_key}</TableCell>
                    <TableCell>{fact.kind}</TableCell>
                    <TableCell>{formatInstant(fact.valid_from)}</TableCell>
                    <TableCell className="font-mono text-xs">
                      {JSON.stringify(fact.payload)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          ) : null}
          {preview.notes.length ? (
            <ul className="space-y-2">
              {preview.notes.slice(0, PREVIEW_ROWS).map((note) => (
                <li key={note.note_id} className="rounded-sm border border-border p-3 text-sm">
                  {note.text}
                </li>
              ))}
            </ul>
          ) : null}
        </Section>
      ) : null}
    </div>
  )
}
