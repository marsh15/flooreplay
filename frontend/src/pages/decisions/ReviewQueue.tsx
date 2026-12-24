import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'

import { Limits, PageHeader, Section, StatusTag } from '@/components/board'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { RetryButton } from '@/components/decisions/RetryButton'
import { WorkspacePicker } from '@/components/decisions/WorkspacePicker'
import { DEMO_WORKSPACE, useDecisionWorkspace } from '@/lib/decision-workspace'
import { assignReviewItem, listReviewItems, resolveReviewItem } from '@/lib/decisions'
import type { ReviewAction, ReviewItem } from '@/lib/decisions-types'
import { useAuth } from '@/components/Auth'
import { ApiError } from '@/lib/http'
import { formatInstant } from '@/lib/status'

type Change = (item: ReviewItem) => Promise<void>

/** These labels end in an item ID, which can be longer than a phone is wide. */
const LONG_LABEL =
  'h-auto min-h-9 max-w-full shrink py-1.5 text-left whitespace-normal wrap-anywhere'

function displayValue(value: unknown) {
  if (value == null) return 'None'
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function ReviewCard({
  item,
  userId,
  onChange,
  pending,
}: {
  item: ReviewItem
  userId: string | undefined
  onChange: (change: Change) => void
  pending: boolean
}) {
  const [reason, setReason] = useState('')
  const hasReason = reason.trim().length > 0
  const isDecision = item.kind === 'decision'
  // The API confirms a field without a new fact only when the note did not mention it.
  const onlyMissing = item.fields.every((field) => field.status === 'missing')
  const resolve = (action: ReviewAction) => onChange(() => resolveReviewItem(item, action, reason))

  return (
    <article className="space-y-4 rounded-sm border border-border bg-card p-4 sm:p-5">
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{item.order_id ?? item.id}</h3>
          <p className="mt-1 font-mono text-xs break-all text-muted-foreground">
            {item.kind} · {item.id} · {formatInstant(item.created_at)}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Assigned to:{' '}
            {item.assignee ? (item.assignee === userId ? 'You' : item.assignee) : 'Unassigned'}
          </p>
        </div>
        <StatusTag tone="limit">Needs review</StatusTag>
      </header>
      {isDecision ? (
        <p className="text-sm">
          This order still needs a final decision.{' '}
          {item.order_id ? (
            <Link
              className="underline underline-offset-2"
              to={`/orders/${encodeURIComponent(item.order_id)}?evaluation=${encodeURIComponent(item.id)}`}
            >
              Open order {item.order_id}
            </Link>
          ) : null}
        </p>
      ) : (
        <ul className="space-y-3">
          {item.fields.map((field) => (
            <li key={field.name} className="border-t border-border pt-3 text-sm">
              <h4 className="font-semibold">{field.name.replaceAll('_', ' ')}</h4>
              <p className="mt-1">
                Claimed value: <span className="font-mono">{displayValue(field.value)}</span>
              </p>
              {field.span ? (
                <p className="mt-1">
                  Quoted from the note: <q lang="und">{field.span.text}</q>{' '}
                  <span className="text-xs text-muted-foreground">
                    (characters {field.span.start}–{field.span.end})
                  </span>
                </p>
              ) : null}
              <p className="mt-1 text-xs text-muted-foreground">
                Field status: {field.status} · Failed checks:{' '}
                {field.failed_checks.join(', ') || 'None recorded'}
              </p>
            </li>
          ))}
        </ul>
      )}
      {isDecision ? null : (
        <label className="block max-w-2xl space-y-1 text-sm font-medium">
          <span className="wrap-anywhere">Reason for {item.id}</span>
          <Input
            value={reason}
            maxLength={2000}
            onChange={(event) => setReason(event.currentTarget.value)}
          />
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {!isDecision && onlyMissing ? (
          <Button
            className={LONG_LABEL}
            disabled={!hasReason || pending}
            onClick={() => resolve('confirm')}
          >
            Confirm not stated in {item.id}
          </Button>
        ) : null}
        {isDecision ? null : (
          <Button
            variant="destructive"
            className={LONG_LABEL}
            disabled={!hasReason || pending}
            onClick={() => resolve('reject')}
          >
            Reject {item.id}
          </Button>
        )}
        {!item.assignee && userId ? (
          <Button
            variant="outline"
            className={LONG_LABEL}
            disabled={pending}
            onClick={() => onChange(() => assignReviewItem(item, userId))}
          >
            Assign {item.id} to me
          </Button>
        ) : null}
      </div>
    </article>
  )
}

export function ReviewQueue() {
  const { user, epoch } = useAuth()
  const workspace = useDecisionWorkspace()
  const client = useQueryClient()
  const writable = Boolean(user) && workspace !== DEMO_WORKSPACE
  const items = useQuery({
    queryKey: ['decisions', 'review-items', workspace, epoch],
    queryFn: () => listReviewItems({ sync: writable }),
  })
  const change = useMutation({
    mutationFn: ({ item, apply }: { item: ReviewItem; apply: Change; workspace: string }) =>
      apply(item),
    // A source with several fields can be partly saved before a failure, so reload either way.
    onSettled: () => client.invalidateQueries({ queryKey: ['decisions', 'review-items'] }),
  })
  // The last result belongs to the workspace it was sent to.
  const own = change.variables?.workspace === workspace
  const signedOut = items.error instanceof ApiError && items.error.status === 401

  return (
    <div className="space-y-8">
      <PageHeader title="Review queue">
        <p className="mt-3 max-w-3xl text-sm leading-6 text-muted-foreground">
          Orders recorded as “needs review” stay here until someone records a final decision. Note
          extractions that failed a check are listed with the text they quote.
        </p>
      </PageHeader>
      <WorkspacePicker />
      <Section
        title="Items needing review"
        detail="Only the assignee or a workspace owner can close a note item. Recording a final decision closes an order."
      >
        {items.isPending ? <p role="status">Loading review items…</p> : null}
        {items.isError ? (
          <Limits tone={signedOut ? 'info' : 'danger'}>
            {signedOut ? (
              'Sign in to see the review queue. It is only available in your own workspaces.'
            ) : (
              <>
                <p className="mb-2">The review items could not be loaded.</p>
                <RetryButton onRetry={() => items.refetch()}>Retry review items</RetryButton>
              </>
            )}
          </Limits>
        ) : null}
        {items.data?.items.length === 0 ? (
          <div role="status" className="rounded-sm border border-border bg-card p-5">
            <h3 className="font-semibold">No items need review</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              New extraction and decision items will appear here.
            </p>
          </div>
        ) : null}
        {items.data?.items.length ? (
          <div className="space-y-4">
            {items.data.items.map((item) => (
              <ReviewCard
                key={item.id}
                item={item}
                userId={user?.id}
                pending={change.isPending}
                onChange={(apply) => change.mutate({ item, apply, workspace })}
              />
            ))}
          </div>
        ) : null}
        {own && change.isSuccess ? (
          <p role="status" className="mt-3 text-sm">
            Review action recorded.
          </p>
        ) : null}
        {own && change.isError ? (
          <Limits tone="danger" role="alert">
            {change.error.message}
          </Limits>
        ) : null}
      </Section>
    </div>
  )
}
