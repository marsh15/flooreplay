import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { StatusTag } from '@/components/board'
import type { Outcome } from '@/lib/decisions-types'

const OUTCOMES: Outcome[] = ['ACCEPT', 'ACCEPT_WITH_CONDITIONS', 'DECLINE', 'NEEDS_REVIEW']

export function RecordDecisionForm({
  engineOutcome,
  onSubmit,
  busy = false,
  success = '',
}: {
  engineOutcome: Outcome
  onSubmit: (finalOutcome: Outcome, reason: string) => void
  busy?: boolean
  success?: string
}) {
  const [outcome, setOutcome] = useState<Outcome>(engineOutcome)
  const [reason, setReason] = useState('')
  const trimmed = reason.trim()
  const override = outcome !== engineOutcome
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (trimmed) onSubmit(outcome, trimmed)
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label htmlFor="final-outcome" className="mb-1.5 block text-sm font-semibold">
          Final decision
        </label>
        <select
          id="final-outcome"
          value={outcome}
          onChange={(event) => setOutcome(event.target.value as Outcome)}
          className="h-10 w-full rounded-sm border border-input bg-card px-3 text-sm shadow-[var(--shadow-control)] focus-visible:outline-2 focus-visible:outline-primary"
        >
          {OUTCOMES.map((option) => (
            <option key={option} value={option}>
              {option.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      </div>
      {override && (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <StatusTag tone="limit">Human override</StatusTag>
          <span>Engine recommended {engineOutcome.replaceAll('_', ' ')}.</span>
        </p>
      )}
      <div>
        <label htmlFor="decision-reason" className="mb-1.5 block text-sm font-semibold">
          Reason for this decision
        </label>
        <textarea
          id="decision-reason"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          required
          rows={3}
          maxLength={2000}
          aria-describedby="decision-reason-help"
          className="block w-full resize-y rounded-sm border border-input bg-card px-3 py-2 text-sm leading-6 transition-[border-color,box-shadow] duration-150 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <p
          id="decision-reason-help"
          className="mt-1.5 flex justify-between gap-4 text-xs text-muted-foreground"
        >
          <span>Record the evidence or business reason behind the final call.</span>
          <span className="shrink-0 tabular-nums">{reason.length} / 2000</span>
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <Button type="submit" disabled={busy || trimmed.length === 0}>
          {busy ? 'Recording…' : 'Record final decision'}
        </Button>
        {success && (
          <p role="status" className="flex items-center gap-2 text-sm text-success-foreground">
            <StatusTag tone="success">Recorded</StatusTag>
            {success}
          </p>
        )}
      </div>
    </form>
  )
}
