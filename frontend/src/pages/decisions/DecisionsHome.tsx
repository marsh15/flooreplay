import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { Ledger, Limits, PageHeader, Section, StatusTag } from '@/components/board'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/components/Auth'
import { RetryButton } from '@/components/decisions/RetryButton'
import { WorkspacePicker } from '@/components/decisions/WorkspacePicker'
import { useDecisionWorkspace } from '@/lib/decision-workspace'
import { listOrders } from '@/lib/decisions'
import { ApiError } from '@/lib/http'
import { formatInstant } from '@/lib/status'
import type { GateState, OrderSummary, Outcome } from '@/lib/decisions-types'

const OUTCOME_LABEL: Record<Outcome, string> = {
  ACCEPT: 'Accept',
  ACCEPT_WITH_CONDITIONS: 'Accept with conditions',
  DECLINE: 'Decline',
  NEEDS_REVIEW: 'Needs review',
}

function statusTone(state: GateState | Outcome) {
  if (state === 'READY' || state === 'ACCEPT') return 'success' as const
  if (state === 'CONFLICTING' || state === 'DECLINE') return 'danger' as const
  if (state === 'STALE' || state === 'INCOMPLETE' || state === 'NEEDS_REVIEW')
    return 'limit' as const
  return 'info' as const
}

const SUMMARY: { key: Outcome | 'ALL'; label: string; tone?: string }[] = [
  { key: 'ALL', label: 'Orders' },
  { key: 'ACCEPT', label: 'Accept', tone: 'bg-[oklch(0.6_0.13_155)]' },
  { key: 'ACCEPT_WITH_CONDITIONS', label: 'With conditions', tone: 'bg-primary' },
  { key: 'NEEDS_REVIEW', label: 'Needs review', tone: 'bg-[oklch(0.7_0.15_75)]' },
  { key: 'DECLINE', label: 'Decline', tone: 'bg-[oklch(0.58_0.2_27)]' },
]

function orderReplayLink(order: OrderSummary) {
  const path = `/orders/${encodeURIComponent(order.order_id)}`
  if (!order.latest) return path
  const query = new URLSearchParams({ cutoff: order.latest.cutoff })
  if (order.latest.policy_digest) query.set('policy', order.latest.policy_digest)
  if (order.latest.evaluation_id) query.set('evaluation', order.latest.evaluation_id)
  return `${path}?${query.toString()}`
}

export function DecisionsHome() {
  const { user, epoch } = useAuth()
  const workspace = useDecisionWorkspace()
  const orders = useQuery({
    queryKey: ['decision-orders', user?.id ?? 'public', epoch, workspace],
    queryFn: listOrders,
  })
  return (
    <div className="space-y-8">
      <PageHeader title="Order decisions">
        <p className="mt-2 max-w-3xl text-base text-muted-foreground">
          Review a proposed decision against the fabric, trims, capacity and approval evidence
          available at a specific cutoff.
        </p>
      </PageHeader>
      <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <WorkspacePicker />
        <Limits tone="info" className="max-w-xl">
          <strong>Synthetic manufacturing data.</strong> Public demo orders use synthetic data from
          a fictional knit-garment exporter.
        </Limits>
      </div>
      <Section
        title="Urgent orders"
        detail="Each order shows the engine’s advice from its last saved evaluation. Open an order to replay it and inspect its evidence and arithmetic."
      >
        {orders.isPending ? (
          <p role="status" aria-busy="true">
            Loading orders…
          </p>
        ) : orders.isError ? (
          <Alert variant="limit">
            <div className="space-y-2">
              {orders.error instanceof ApiError && orders.error.status === 404 ? (
                <p>
                  This workspace could not be found on the server. Choose another workspace, or open
                  the shortfall investigations below.
                </p>
              ) : (
                <p>
                  Orders could not be loaded. Try again when the decisions service is available.
                </p>
              )}
              <RetryButton onRetry={() => orders.refetch()}>Retry orders</RetryButton>
            </div>
          </Alert>
        ) : orders.data.orders.length === 0 ? (
          <div role="status" className="rounded-sm border border-border bg-card p-5">
            <h3 className="font-semibold">No orders yet</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Import an order request and its evidence to start a replay.
            </p>
            <Button className="mt-4" asChild>
              <Link to="/imports">Import evidence</Link>
            </Button>
          </div>
        ) : (
          <div className="space-y-4">
            <Ledger className="grid-cols-2 sm:grid-cols-5">
              {SUMMARY.map(({ key, label, tone }) => {
                const count =
                  key === 'ALL'
                    ? orders.data.orders.length
                    : orders.data.orders.filter((order) => order.latest?.outcome === key).length
                return (
                  <div key={key} className="bg-card px-4 py-3 max-sm:last:col-span-2">
                    <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      {tone && (
                        <span aria-hidden="true" className={`size-1.5 rounded-full ${tone}`} />
                      )}
                      {label}
                    </dt>
                    <dd className="mt-1 text-3xl leading-none font-bold tabular-nums font-stretch-semi-condensed">
                      {count}
                    </dd>
                  </div>
                )
              })}
            </Ledger>
            <div
              className="overflow-x-auto rounded-sm border border-border bg-card max-md:overflow-visible max-md:border-0 max-md:bg-transparent"
              tabIndex={0}
              aria-label="Urgent orders table"
            >
              <table className="w-full text-left text-sm max-md:block md:min-w-[44rem]">
                <thead className="border-b border-border bg-muted/60 text-xs text-muted-foreground max-md:hidden">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 font-medium">
                      Order
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      Style
                    </th>
                    <th scope="col" className="px-3 py-2.5 font-medium">
                      Ship date
                    </th>
                    <th scope="col" className="px-3 py-2.5 text-right font-medium">
                      Quantity
                    </th>
                    <th scope="col" className="px-3 py-2.5 pl-6 font-medium">
                      Last saved advice
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-medium">
                      Gate
                    </th>
                  </tr>
                </thead>
                <tbody className="max-md:block max-md:space-y-3">
                  {orders.data.orders.map((order) => (
                    <tr
                      key={order.order_id}
                      className="group relative border-t border-border align-top first:border-t-0 max-md:grid max-md:grid-cols-2 max-md:gap-x-4 max-md:gap-y-3 max-md:rounded-sm max-md:border max-md:bg-card max-md:p-4 max-md:first:border-t"
                    >
                      <th
                        scope="row"
                        className="px-4 py-3.5 font-normal max-md:col-span-2 max-md:p-0"
                      >
                        <Link
                          className="font-mono text-[0.9375rem] font-semibold whitespace-nowrap text-primary underline decoration-primary/40 underline-offset-4 group-hover:decoration-primary focus-visible:outline-2 after:absolute after:inset-0 after:content-['']"
                          to={orderReplayLink(order)}
                        >
                          {order.order_id}
                        </Link>
                        <span className="mt-0.5 block text-sm text-muted-foreground">
                          {order.buyer}
                        </span>
                      </th>
                      <td
                        data-label="Style"
                        className="p-3 max-md:p-0 max-md:before:mb-0.5 max-md:before:block max-md:before:text-xs max-md:before:font-medium max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)] max-md:before:font-sans px-3 py-3.5 font-mono text-xs leading-6"
                      >
                        {order.style_id}
                      </td>
                      <td
                        data-label="Ship date"
                        className="p-3 max-md:p-0 max-md:before:mb-0.5 max-md:before:block max-md:before:text-xs max-md:before:font-medium max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)] max-md:before:font-sans px-3 py-3.5 whitespace-nowrap tabular-nums"
                      >
                        {order.ship_date}
                      </td>
                      <td
                        data-label="Quantity"
                        className="p-3 max-md:p-0 max-md:before:mb-0.5 max-md:before:block max-md:before:text-xs max-md:before:font-medium max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)] max-md:before:font-sans px-3 py-3.5 whitespace-nowrap tabular-nums md:text-right"
                      >
                        {order.total_qty === null ? 'Not recorded' : `${order.total_qty} pcs`}
                      </td>
                      <td
                        data-label="Last saved advice"
                        className="p-3 max-md:p-0 max-md:before:mb-0.5 max-md:before:block max-md:before:text-xs max-md:before:font-medium max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)] max-md:before:font-sans px-3 py-3.5 md:pl-6"
                      >
                        {order.latest ? (
                          <>
                            <StatusTag
                              className="whitespace-normal"
                              tone={statusTone(order.latest.outcome)}
                            >
                              {OUTCOME_LABEL[order.latest.outcome]}
                            </StatusTag>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {formatInstant(order.latest.cutoff)}
                            </p>
                            {order.latest.outdated && (
                              <Link
                                className="relative z-10 mt-1 inline-block text-xs font-semibold text-primary underline underline-offset-2"
                                to={`/orders/${encodeURIComponent(order.order_id)}`}
                              >
                                Evidence or policy changed since. Replay {order.order_id} now
                              </Link>
                            )}
                          </>
                        ) : (
                          <span className="text-muted-foreground">Not evaluated yet</span>
                        )}
                      </td>
                      <td
                        data-label="Gate"
                        className="p-3 max-md:p-0 max-md:before:mb-0.5 max-md:before:block max-md:before:text-xs max-md:before:font-medium max-md:before:text-muted-foreground max-md:before:content-[attr(data-label)] max-md:before:font-sans px-4 py-3.5"
                      >
                        {order.latest ? (
                          <StatusTag tone={statusTone(order.latest.gate_state)}>
                            {order.latest.gate_state}
                          </StatusTag>
                        ) : (
                          '—'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Section>
      <p className="text-xs text-muted-foreground">
        <Link className="underline underline-offset-2" to="/investigations">
          Shortfall investigations (v1)
        </Link>
      </p>
    </div>
  )
}
