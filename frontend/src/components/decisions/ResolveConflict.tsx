import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'

import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { resolveConflict } from '@/lib/decisions'
import type { DecisionView, FactView } from '@/lib/decisions-types'
import { formatClock } from '@/lib/status'

export interface LotConflict {
  ruleId: string
  lot: FactView
  claim: FactView
  resolved: boolean
}

/** Gate findings a person can settle: one lot and one QC claim against it. */
export function lotConflicts(view: DecisionView): LotConflict[] {
  const facts = new Map(view.facts.map((fact) => [fact.id, fact]))
  return view.gate.findings.flatMap((finding) => {
    const resolved = finding.code === 'conflict_resolved'
    if (!finding.rule_id || (!resolved && finding.code !== 'conflict_rule')) return []
    const named = finding.fact_ids.flatMap((id) => facts.get(id) ?? [])
    const lot = named.find((fact) => fact.kind === 'fabric_lot')
    const claim = named.find((fact) => fact.kind === 'fabric_qc')
    return lot && claim ? [{ ruleId: finding.rule_id, lot, claim, resolved }] : []
  })
}

function quantity(fact: FactView): { value: string; unit: string } {
  const qty = fact.payload.qty as { value?: unknown; unit?: unknown } | undefined
  return { value: String(qty?.value ?? 'unknown'), unit: String(qty?.unit ?? '') }
}

export function ResolveConflict({
  conflict,
  onReplay,
}: {
  conflict: LotConflict
  onReplay: () => void
}) {
  const [usable, setUsable] = useState('')
  const [reason, setReason] = useState('')
  const resolve = useMutation({ mutationFn: resolveConflict })
  const { lot, claim, ruleId, resolved } = conflict
  const stock = quantity(lot)
  const claimed = quantity(claim)
  const name = lot.entity_key.replace(/^lot:/, '')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    resolve.mutate({
      rule_id: ruleId,
      left_fact_id: lot.id,
      right_fact_id: claim.id,
      usable_qty: usable.trim(),
      reason: reason.trim(),
    })
  }

  return (
    <form
      onSubmit={submit}
      aria-label={`Resolve lot ${name}`}
      className="space-y-4 rounded-sm border border-border bg-card p-4"
    >
      <div>
        <h3 className="font-semibold">
          {resolved ? 'Change the usable quantity of' : 'Resolve'} lot {name}
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Stock says {stock.value} {stock.unit}. The QC claim “{String(claim.payload.issue ?? '')}”
          covers {claimed.value} {claimed.unit}. Enter what is usable after this claim only; other
          claims on the lot are deducted separately.
        </p>
      </div>
      <label className="block max-w-xs space-y-1 text-sm font-medium">
        Usable quantity of {name} ({stock.unit})
        <Input
          inputMode="decimal"
          pattern="\d+(\.\d{1,3})?"
          title="Digits with up to three decimal places"
          required
          value={usable}
          onChange={(event) => setUsable(event.currentTarget.value)}
        />
      </label>
      <label className="block max-w-2xl space-y-1 text-sm font-medium">
        Reason for {name}
        <Input
          required
          maxLength={2000}
          value={reason}
          onChange={(event) => setReason(event.currentTarget.value)}
        />
      </label>
      {resolve.isError ? <Alert variant="destructive">{resolve.error.message}</Alert> : null}
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={resolve.isPending || !usable.trim() || !reason.trim()}>
          {resolve.isPending ? 'Saving…' : 'Save usable quantity'}
        </Button>
        {resolve.data ? (
          <>
            <p role="status" className="text-sm">
              Saved. Replays include it from {formatClock(resolve.data.usable_from, true)} IST.
            </p>
            <Button type="button" variant="outline" onClick={onReplay}>
              Refresh replay
            </Button>
          </>
        ) : null}
      </div>
    </form>
  )
}
