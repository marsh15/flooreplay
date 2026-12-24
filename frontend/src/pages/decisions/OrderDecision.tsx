import { useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/components/Auth'
import { ConstraintCard } from '@/components/decisions/ConstraintCard'
import { FactDrawer } from '@/components/decisions/FactDrawer'
import { FreshnessBadge } from '@/components/decisions/FreshnessBadge'
import { GateBanner } from '@/components/decisions/GateBanner'
import { RecordDecisionForm } from '@/components/decisions/RecordDecisionForm'
import { RetryButton } from '@/components/decisions/RetryButton'
import { ResolveConflict, lotConflicts } from '@/components/decisions/ResolveConflict'
import { Ledger, LedgerCell, PageHeader, Section, StatusTag } from '@/components/board'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { refreshReplays } from '@/lib/decision-cache'
import { DEMO_WORKSPACE, useDecisionWorkspace } from '@/lib/decision-workspace'
import { getOrderDecision, recordDecision } from '@/lib/decisions'
import { ApiError } from '@/lib/http'
import { formatInstant, isUtcIso } from '@/lib/status'
import type { Condition, DecisionView, Outcome, RecordDecisionBody } from '@/lib/decisions-types'

const OUTCOME_LABEL: Record<Outcome, string> = {
  ACCEPT: 'Accept',
  ACCEPT_WITH_CONDITIONS: 'Accept with conditions',
  DECLINE: 'Decline',
  NEEDS_REVIEW: 'Needs review',
}

const GATE_LABEL = {
  READY: 'Evidence ready',
  STALE: 'Evidence stale',
  INCOMPLETE: 'Evidence incomplete',
  CONFLICTING: 'Conflicting evidence',
} as const

function outcomeTone(outcome: Outcome) {
  if (outcome === 'ACCEPT') return 'success' as const
  if (outcome === 'DECLINE') return 'danger' as const
  if (outcome === 'ACCEPT_WITH_CONDITIONS') return 'info' as const
  return 'limit' as const
}

function conditionText(condition: Condition) {
  if (condition.type === 'overtime')
    return `Schedule ${condition.hours_per_line_per_day} overtime hours per line per day across ${condition.lines} lines for ${condition.days} days.`
  if (condition.type === 'split_shipment')
    return `Ship ${condition.covered_qty} pcs of ${condition.colour} first; ship the remaining ${condition.remainder_qty} pcs by ${condition.remainder_ship_date}.`
  return 'A condition is recorded for this recommendation.'
}

export function OrderDecision() {
  const { orderId = '' } = useParams()
  const workspace = useDecisionWorkspace()
  return (
    <OrderReplay
      key={JSON.stringify([workspace, orderId])}
      orderId={orderId}
      workspace={workspace}
    />
  )
}

function OrderReplay({ orderId, workspace }: { orderId: string; workspace: string }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedCutoff = searchParams.get('cutoff')
  const policy = searchParams.get('policy') ?? undefined
  const evaluation = searchParams.get('evaluation') ?? undefined
  const cutoff = isUtcIso(requestedCutoff) ? requestedCutoff : undefined
  const invalidCutoff = requestedCutoff !== null && cutoff === undefined
  const { user, epoch } = useAuth()
  const queryClient = useQueryClient()
  const [factId, setFactId] = useState<string | null>(null)
  const [lastSaved, setLastSaved] = useState<{ digest: string; id: string } | null>(null)
  const attempt = useRef<{ request: string; key: string } | null>(null)
  const queryPrefix = ['order-decision', user?.id ?? 'public', epoch, workspace, orderId]
  const decision = useQuery({
    queryKey: [...queryPrefix, cutoff ?? 'latest', policy ?? 'adopted', evaluation],
    queryFn: () => getOrderDecision(orderId, { cutoff, policy, evaluation }),
    enabled: Boolean(orderId),
    refetchOnReconnect: Boolean(cutoff),
    refetchOnWindowFocus: Boolean(cutoff),
  })
  const record = useMutation({
    mutationFn: (body: RecordDecisionBody) => recordDecision(orderId, body),
  })
  if (decision.isPending)
    return (
      <p role="status" aria-busy="true">
        Loading order decision…
      </p>
    )
  if (decision.isError)
    return (
      <Alert variant="limit">
        <div className="space-y-2">
          <p>This order decision could not be loaded.</p>
          <RetryButton onRetry={() => decision.refetch()}>Retry decision</RetryButton>
          <Button asChild variant="link">
            <Link to="/">Back to orders</Link>
          </Button>
        </div>
      </Alert>
    )
  const view = decision.data
  const canRecord = Boolean(user) && workspace !== DEMO_WORKSPACE
  const savedId = lastSaved?.digest === view.decision_digest ? lastSaved.id : undefined
  const replayChanged = record.error instanceof ApiError && record.error.code === 'REPLAY_CHANGED'
  function submitDecision(finalOutcome: Outcome, reason: string) {
    if (!canRecord || view.recordable === false || !view.settled || record.isPending) return
    const body = {
      cutoff: view.cutoff,
      evaluation_id: view.evaluation_id ?? undefined,
      policy_digest: view.policy.digest,
      decision_digest: view.decision_digest,
      final_outcome: finalOutcome,
      reason,
    }
    const request = JSON.stringify(body)
    if (attempt.current?.request !== request)
      attempt.current = { request, key: crypto.randomUUID() }
    record.mutate(
      { ...body, idempotency_key: attempt.current.key },
      {
        onSuccess: (saved) => {
          attempt.current = null
          const pinned = new URLSearchParams(searchParams)
          pinned.set('cutoff', body.cutoff)
          pinned.set('policy', body.policy_digest)
          if (saved.evaluation_id) pinned.set('evaluation', saved.evaluation_id)
          const replayKey = [...queryPrefix, body.cutoff, body.policy_digest, saved.evaluation_id]
          queryClient.setQueryData<DecisionView>(replayKey, (previous = view) => {
            if (previous.decision_digest !== body.decision_digest) return previous
            return {
              ...previous,
              evaluation_id: saved.evaluation_id ?? previous.evaluation_id,
              records: [...previous.records.filter((item) => item.id !== saved.id), saved],
            }
          })
          setLastSaved({ digest: body.decision_digest, id: saved.id })
          setSearchParams(pinned, { replace: true })
          void queryClient.invalidateQueries({ queryKey: replayKey })
          void queryClient.invalidateQueries({ queryKey: ['decisions', 'review-items'] })
          void queryClient.invalidateQueries({
            queryKey: ['decision-orders', user?.id ?? 'public', epoch, workspace],
          })
        },
      },
    )
  }
  const latestFactBySource = [
    ...new Map(
      [...view.facts]
        .sort((left, right) => left.known_at.localeCompare(right.known_at))
        .map((fact) => [fact.source, fact]),
    ).values(),
  ]
  const timelineParams = new URLSearchParams()
  if (cutoff) timelineParams.set('cutoff', cutoff)
  if (policy) timelineParams.set('policy', policy)
  if (evaluation) {
    timelineParams.set('cutoff', view.cutoff)
    timelineParams.set('policy', view.policy.digest)
    timelineParams.set('evaluation', evaluation)
  }
  const timelineQuery = timelineParams.size ? `?${timelineParams.toString()}` : ''
  const adoptedParams = new URLSearchParams(searchParams)
  adoptedParams.delete('policy')
  adoptedParams.delete('evaluation')
  if (evaluation) adoptedParams.set('cutoff', view.cutoff)
  const passed = view.constraints.filter((item) => item.status === 'PASS').length
  const failed = view.constraints.filter((item) => item.status === 'FAIL').length
  const unevaluated = view.constraints.length - passed - failed
  // Settling a conflict adds new evidence, so it is offered on the latest replay only.
  const conflicts = canRecord ? lotConflicts(view) : []
  const latest = !cutoff && !evaluation
  const otherSaved =
    view.saved_evaluations?.filter((item) => item.evaluation_id !== view.evaluation_id) ?? []
  return (
    <div className="space-y-8">
      <PageHeader
        title={
          <>
            Order <span className="font-mono">{view.order_id}</span>
          </>
        }
        actions={
          <>
            {(policy || evaluation) && (
              <Button asChild variant="outline">
                <Link to={{ search: adoptedParams.toString() }}>Replay with adopted policy</Link>
              </Button>
            )}
            {evaluation && (
              <Button asChild variant="outline">
                <Link to={{ search: '' }}>Replay latest evidence</Link>
              </Button>
            )}
            <Button asChild variant="outline">
              <Link to={`/orders/${encodeURIComponent(orderId)}/timeline${timelineQuery}`}>
                Knowledge timeline
              </Link>
            </Button>
          </>
        }
      >
        <p className="mt-2 max-w-3xl text-base text-muted-foreground">
          Decision evidence known by {formatInstant(view.cutoff)}.
        </p>
      </PageHeader>
      {!view.settled && (
        <Alert variant="limit">This replay is unsettled and may change as more facts arrive.</Alert>
      )}
      {invalidCutoff && (
        <Alert variant="limit" role="status">
          The cutoff in this link is not a valid UTC time. Showing the latest available replay.
        </Alert>
      )}
      <div className="space-y-2">
        <Ledger className="grid-cols-2 lg:grid-cols-4">
          <LedgerCell
            label="Engine recommendation"
            note={
              view.recommendation.candidate_outcome
                ? `Pending approval: ${OUTCOME_LABEL[view.recommendation.candidate_outcome]}`
                : 'Advice only; a person records the final call'
            }
          >
            <StatusTag tone={outcomeTone(view.recommendation.outcome)} className="text-sm">
              {OUTCOME_LABEL[view.recommendation.outcome]}
            </StatusTag>
          </LedgerCell>
          <LedgerCell
            label="Evidence gate"
            note={`${view.gate.findings.length} ${view.gate.findings.length === 1 ? 'finding' : 'findings'}`}
          >
            <StatusTag
              tone={
                view.gate.state === 'READY'
                  ? 'success'
                  : view.gate.state === 'CONFLICTING'
                    ? 'danger'
                    : 'limit'
              }
              className="text-sm"
            >
              {GATE_LABEL[view.gate.state]}
            </StatusTag>
          </LedgerCell>
          <LedgerCell
            label="Constraint checks"
            note={
              failed
                ? `${failed} failed${unevaluated ? ` · ${unevaluated} not evaluated` : ''}`
                : unevaluated
                  ? `${unevaluated} not evaluated`
                  : 'All evaluated checks pass'
            }
          >
            <span className="text-2xl leading-none font-bold tabular-nums font-stretch-semi-condensed">
              {passed}
              <span className="text-base font-semibold text-muted-foreground">
                {' '}
                / {view.constraints.length} pass
              </span>
            </span>
          </LedgerCell>
          <LedgerCell label="Ship date">
            <span className="text-2xl leading-none font-bold tabular-nums font-stretch-semi-condensed">
              {view.ship_date ?? 'Not recorded'}
            </span>
          </LedgerCell>
        </Ledger>
        <p className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
          <span>
            <strong className="font-semibold text-foreground">Policy:</strong> {view.policy.label}
          </span>
          <span className="min-w-0 font-mono break-all">
            <strong className="font-sans font-semibold text-foreground">Decision digest:</strong>{' '}
            {view.decision_digest}
          </span>
        </p>
      </div>
      <Section
        title="Evidence gate"
        detail="Every finding includes its rule and supporting fact IDs."
      >
        <GateBanner gate={view.gate} onOpenFact={setFactId} />
        {latest &&
          conflicts.map((conflict) => (
            <ResolveConflict
              key={`${conflict.ruleId}:${conflict.lot.id}:${conflict.claim.id}`}
              conflict={conflict}
              onReplay={() => void refreshReplays(queryClient)}
            />
          ))}
        {!latest && conflicts.some((conflict) => !conflict.resolved) && (
          <Alert variant="info">
            <Link className="font-semibold underline underline-offset-2" to={{ search: '' }}>
              Replay the latest evidence
            </Link>{' '}
            to resolve this conflict.
          </Alert>
        )}
        {view.constraints.some((result) => result.pending_review_fact_ids.length > 0) && (
          <Alert variant="limit">
            <p>Some evidence affecting this decision needs a human review.</p>
            <Link className="ml-1 font-semibold underline underline-offset-2" to="/review">
              Open the review queue
            </Link>
          </Alert>
        )}
        <div className="grid gap-x-6 gap-y-2 rounded-sm border border-border bg-card px-4 py-3 text-sm">
          <p className="text-xs font-medium text-muted-foreground">Latest fact from each source</p>
          {latestFactBySource.map((fact) => (
            <FreshnessBadge
              key={fact.id}
              factId={fact.id}
              source={fact.source}
              validFrom={fact.valid_from}
              cutoff={view.cutoff}
              findingState={
                view.gate.findings.find(
                  (finding) => finding.state !== 'READY' && finding.fact_ids.includes(fact.id),
                )?.state
              }
            />
          ))}
        </div>
      </Section>
      <Section
        title="Recommendation"
        detail="The deterministic engine result is advice; the merchandiser records the final call."
      >
        <div className="space-y-4 rounded-sm border border-border bg-card p-4">
          <div className="flex flex-wrap items-center gap-3">
            <StatusTag tone={outcomeTone(view.recommendation.outcome)}>
              {view.recommendation.outcome.replaceAll('_', ' ')}
            </StatusTag>
            <span>Engine recommendation</span>
          </div>
          {view.recommendation.candidate_outcome && (
            <p className="text-sm">
              Outcome pending approval:{' '}
              <strong>{view.recommendation.candidate_outcome.replaceAll('_', ' ')}</strong>
            </p>
          )}
          {view.recommendation.reasons.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {view.recommendation.reasons.map((reason, index) => (
                <li key={`${index}:${reason}`}>{reason}</li>
              ))}
            </ul>
          )}
          {view.recommendation.conditions.length > 0 && (
            <div>
              <h3 className="mb-2 font-semibold">Conditions</h3>
              <ul className="list-disc space-y-2 pl-5 text-sm">
                {view.recommendation.conditions.map((condition, index) => (
                  <li key={`${condition.type}:${index}`}>{conditionText(condition)}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Section>
      <Section
        title="Constraint checks"
        detail="Arithmetic is shown in the order the engine evaluated it."
      >
        {view.constraints.length ? (
          <div className="grid min-w-0 gap-4 lg:grid-cols-2">
            {view.constraints.map((result, index) => (
              <ConstraintCard
                key={`${result.constraint}:${result.subject}:${index}`}
                result={result}
                onOpenFact={setFactId}
              />
            ))}
          </div>
        ) : (
          <p role="status">No constraints were evaluated.</p>
        )}
      </Section>
      {otherSaved.length > 0 && (
        <Section title="Earlier recorded decisions">
          <ul className="space-y-2 text-sm">
            {otherSaved.map((item) => (
              <li key={item.evaluation_id}>
                <Button asChild variant="link" className="h-auto p-0">
                  <Link
                    to={{
                      search: new URLSearchParams({
                        cutoff: item.cutoff,
                        policy: item.policy_digest,
                        evaluation: item.evaluation_id,
                      }).toString(),
                    }}
                  >
                    Recorded decision · {formatInstant(item.cutoff)}
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section
        title="Record the final decision"
        detail="A final outcome and a written reason are stored with the replay cutoff."
      >
        {!canRecord && (
          <Alert variant="info">
            Recording a decision needs a signed-in account and a private workspace. The public demo
            is read only.
          </Alert>
        )}
        {canRecord && view.recordable === false && (
          <Alert variant="info">Replay with the adopted policy to record a new decision.</Alert>
        )}
        {canRecord && view.recordable !== false && !view.settled && (
          <Alert variant="info">Choose a settled cutoff to record a decision.</Alert>
        )}
        {canRecord && view.recordable !== false && view.settled && (
          <div className="max-w-2xl space-y-4 rounded-sm border border-border bg-card p-4">
            {record.isError && (
              <Alert variant="destructive">
                {record.error.message}
                {replayChanged && (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      record.reset()
                      void decision.refetch()
                    }}
                  >
                    Reload replay
                  </Button>
                )}
              </Alert>
            )}
            <RecordDecisionForm
              key={`${view.decision_digest}:${view.cutoff}:${savedId ?? ''}`}
              engineOutcome={view.recommendation.outcome}
              onSubmit={submitDecision}
              busy={record.isPending}
              success={
                savedId && record.isSuccess ? 'Final decision recorded with its reason.' : ''
              }
            />
          </div>
        )}
      </Section>
      {view.records.length > 0 && (
        <Section
          title="Recorded decisions"
          detail="Human decisions remain linked to the exact engine replay."
        >
          <ol className="space-y-3">
            {view.records.map((item) => (
              <li key={item.id} className="rounded-sm border border-border bg-card p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusTag tone={item.override ? 'limit' : 'success'}>
                    {item.override ? 'Human override' : 'Recorded outcome'}
                  </StatusTag>
                  <strong>{item.final_outcome.replaceAll('_', ' ')}</strong>
                  <span className="text-sm text-muted-foreground">
                    by {item.reviewer} · {formatInstant(item.recorded_at)}
                  </span>
                </div>
                <p className="mt-2 text-sm">{item.reason}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Engine recommendation: {item.engine_outcome.replaceAll('_', ' ')}
                </p>
              </li>
            ))}
          </ol>
        </Section>
      )}
      <FactDrawer factId={factId} facts={view.facts} onClose={() => setFactId(null)} />
    </div>
  )
}
