import { useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useAuth } from '@/components/Auth'
import { FactDrawer } from '@/components/decisions/FactDrawer'
import { KnowledgeScrubber } from '@/components/decisions/KnowledgeScrubber'
import { RetryButton } from '@/components/decisions/RetryButton'
import { PageHeader, Section, StatusTag } from '@/components/board'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useDecisionWorkspace } from '@/lib/decision-workspace'
import { getOrderDecision, getOrderTimeline } from '@/lib/decisions'
import type { TimelineCursor } from '@/lib/decisions-types'
import { ApiError } from '@/lib/http'
import { formatInstant, isUtcIso } from '@/lib/status'

function utcKey(instant: string) {
  return instant.replace(/(?:\.(\d+))?Z$/, (_, digits: string = '') => `.${digits.padEnd(6, '0')}Z`)
}

function closestIndex(times: string[], instant: string) {
  const target = utcKey(instant)
  let result = 0
  for (let index = 0; index < times.length; index += 1) {
    if (utcKey(times[index]) <= target) result = index
  }
  return result
}

export function Timeline() {
  const { orderId = '' } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedCutoff = searchParams.get('cutoff')
  const policy = searchParams.get('policy') ?? undefined
  const evaluation = searchParams.get('evaluation') ?? undefined
  const validCutoff = isUtcIso(requestedCutoff) ? requestedCutoff : undefined
  const invalidCutoff = requestedCutoff !== null && validCutoff === undefined
  const { user, epoch } = useAuth()
  const workspace = useDecisionWorkspace()
  const [factId, setFactId] = useState<string | null>(null)
  const timeline = useInfiniteQuery({
    queryKey: ['order-timeline', user?.id ?? 'public', epoch, workspace, orderId, policy],
    initialPageParam: null as TimelineCursor | null,
    queryFn: ({ pageParam }) => getOrderTimeline(orderId, policy, pageParam),
    getNextPageParam: (page) => page.next_before ?? undefined,
    enabled: Boolean(orderId),
  })
  const pages = useMemo(() => timeline.data?.pages.slice().reverse() ?? [], [timeline.data])
  const times = useMemo(() => [...new Set(pages.flatMap((page) => page.knowledge_times))], [pages])
  const events = useMemo(() => pages.flatMap((page) => page.events), [pages])
  const groups = useMemo(() => {
    const result: { knownAt: string; events: typeof events }[] = []
    for (const event of events) {
      const last = result.at(-1)
      if (last && last.knownAt === event.known_at) last.events.push(event)
      else result.push({ knownAt: event.known_at, events: [event] })
    }
    return result
  }, [events])
  const index = useMemo(
    () => (validCutoff ? closestIndex(times, validCutoff) : Math.max(0, times.length - 1)),
    [times, validCutoff],
  )
  const selectedTime = times[index]
  const replayCutoff = validCutoff ?? selectedTime
  const decision = useQuery({
    queryKey: [
      'timeline-decision',
      user?.id ?? 'public',
      epoch,
      workspace,
      orderId,
      replayCutoff ?? 'latest',
      policy ?? 'adopted',
      evaluation,
      factId,
    ],
    queryFn: () =>
      getOrderDecision(orderId, {
        cutoff: replayCutoff,
        policy,
        evaluation,
        evidence: factId ?? undefined,
      }),
    enabled: Boolean(orderId && timeline.data && replayCutoff),
  })
  function changeCutoff(nextIndex: number) {
    const next = times[nextIndex]
    if (next) {
      const updated = new URLSearchParams(searchParams)
      updated.set('cutoff', next)
      updated.delete('evaluation')
      setFactId(null)
      setSearchParams(updated, { replace: true })
    }
  }
  const decisionParams = new URLSearchParams()
  if (replayCutoff) decisionParams.set('cutoff', replayCutoff)
  if (policy) decisionParams.set('policy', policy)
  if (evaluation) decisionParams.set('evaluation', evaluation)
  const decisionQuery = decisionParams.size ? `?${decisionParams.toString()}` : ''

  if (timeline.isPending)
    return (
      <p role="status" aria-busy="true">
        Loading knowledge timeline…
      </p>
    )
  if (timeline.isError && !timeline.data)
    return (
      <Alert variant="limit">
        <div className="space-y-2">
          <p>The order timeline could not be loaded.</p>
          <RetryButton onRetry={() => timeline.refetch()}>Retry timeline</RetryButton>
        </div>
      </Alert>
    )
  return (
    <div className="space-y-8">
      <PageHeader
        title={
          <>
            Timeline · <span className="font-mono">{orderId}</span>
          </>
        }
        actions={
          <Button asChild variant="outline">
            <Link to={`/orders/${encodeURIComponent(orderId)}${decisionQuery}`}>
              Back to decision
            </Link>
          </Button>
        }
      >
        <p className="mt-2 max-w-3xl text-base text-muted-foreground">
          Replay what the system could know at each historical cutoff. Times are shown in India
          Standard Time.
        </p>
      </PageHeader>
      {invalidCutoff && (
        <Alert variant="limit" role="status">
          The cutoff in this link is not a valid time. Showing the latest available knowledge time.
        </Alert>
      )}
      <Section
        title="Knowledge-time replay"
        detail="Move the cutoff to see which facts were known and how the decision changed."
      >
        {times.length ? (
          <KnowledgeScrubber times={times} value={index} onChange={changeCutoff} />
        ) : (
          <p role="status">No knowledge times are recorded for this order.</p>
        )}
        {replayCutoff && decision.isPending && (
          <p role="status" aria-busy="true">
            Replaying the decision…
          </p>
        )}
        {decision.isError && (
          <Alert variant="limit" role="alert">
            <div className="space-y-2">
              <p>
                The decision could not be replayed at this cutoff.
                {decision.error instanceof ApiError ? ` ${decision.error.message}` : ''}
              </p>
              <RetryButton onRetry={() => decision.refetch()}>Retry replay</RetryButton>
            </div>
          </Alert>
        )}
        {decision.data && (
          <div className="space-y-3 rounded-sm border border-border bg-card p-4">
            <div className="flex flex-wrap items-center gap-3">
              <StatusTag
                tone={
                  decision.data.gate.state === 'READY'
                    ? 'success'
                    : decision.data.gate.state === 'CONFLICTING'
                      ? 'danger'
                      : 'limit'
                }
              >
                Gate: {decision.data.gate.state}
              </StatusTag>
              <StatusTag
                tone={
                  decision.data.recommendation.outcome === 'ACCEPT'
                    ? 'success'
                    : decision.data.recommendation.outcome === 'DECLINE'
                      ? 'danger'
                      : decision.data.recommendation.outcome === 'ACCEPT_WITH_CONDITIONS'
                        ? 'info'
                        : 'limit'
                }
              >
                {decision.data.recommendation.outcome.replaceAll('_', ' ')}
              </StatusTag>
              <span className="text-sm">Cutoff {formatInstant(decision.data.cutoff, true)}</span>
            </div>
            <p className="text-xs break-all text-muted-foreground">
              <strong className="font-semibold text-foreground">Decision digest:</strong>{' '}
              <span className="font-mono">{decision.data.decision_digest}</span>
            </p>
          </div>
        )}
      </Section>
      <Section
        title="Knowledge events"
        detail="Events are ordered by when the system learned each fact."
      >
        {timeline.hasNextPage && (
          <Button
            variant="outline"
            className="mb-4"
            disabled={timeline.isFetchingNextPage}
            onClick={() => void timeline.fetchNextPage()}
          >
            {timeline.isFetchingNextPage ? 'Loading earlier events…' : 'Load earlier events'}
          </Button>
        )}
        {timeline.isFetchNextPageError && (
          <Alert variant="limit">Earlier events could not be loaded.</Alert>
        )}
        {events.length ? (
          <ol className="overflow-hidden rounded-sm border border-border bg-card">
            {groups.map((group) => (
              <li key={group.knownAt} className="border-t border-border first:border-t-0">
                <div className="flex items-center gap-2 border-b border-border bg-muted/50 px-4 py-1.5">
                  <span aria-hidden="true" className="size-1.5 rounded-full bg-foreground" />
                  <time className="font-mono text-xs font-semibold" dateTime={group.knownAt}>
                    {formatInstant(group.knownAt, true)}
                  </time>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    · {group.events.length} {group.events.length === 1 ? 'fact' : 'facts'} learned
                  </span>
                </div>
                <ul className="divide-y divide-border">
                  {group.events.map((event) => (
                    <li
                      key={event.fact_id}
                      className="grid gap-x-4 gap-y-1 px-4 py-2 md:grid-cols-[9rem_minmax(0,1fr)_minmax(0,16rem)] md:items-baseline"
                    >
                      <span>
                        <StatusTag>{event.kind}</StatusTag>
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm wrap-anywhere">{event.summary}</p>
                        <p className="mt-0.5 text-xs wrap-anywhere text-muted-foreground">
                          Entity: <span className="font-mono">{event.entity_key}</span> · Source:{' '}
                          {event.source}
                        </p>
                      </div>
                      <Button
                        variant="link"
                        className="h-auto max-w-full shrink justify-start px-0 py-0.5 text-left text-xs whitespace-normal wrap-anywhere"
                        onClick={() => {
                          if (replayCutoff && utcKey(event.known_at) > utcKey(replayCutoff))
                            changeCutoff(times.indexOf(event.known_at))
                          setFactId(event.fact_id)
                        }}
                      >
                        Open fact {event.fact_id}
                      </Button>
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        ) : (
          <p role="status">No events are recorded.</p>
        )}
      </Section>
      <FactDrawer
        factId={decision.isPending ? null : factId}
        facts={decision.data?.facts ?? []}
        onClose={() => setFactId(null)}
      />
    </div>
  )
}
