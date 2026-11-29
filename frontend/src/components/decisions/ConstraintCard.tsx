import { EvidenceList, StatusTag } from '@/components/board'
import { cn } from '@/lib/utils'
import type { ConstraintResult } from '@/lib/decisions-types'

const STATUS_LABEL = { PASS: 'Pass', FAIL: 'Fail', NOT_EVALUATED: 'Not evaluated' } as const

function constraintName(constraint: string) {
  const words = constraint.replaceAll('_', ' ').toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function ConstraintCard({
  result,
  onOpenFact,
}: {
  result: ConstraintResult
  onOpenFact: (id: string) => void
}) {
  const tone = result.status === 'PASS' ? 'success' : result.status === 'FAIL' ? 'danger' : 'limit'
  return (
    <article
      className={cn(
        'flex min-w-0 flex-col rounded-sm border bg-card',
        result.status === 'FAIL' ? 'border-danger-border' : 'border-border',
      )}
      aria-label={`${constraintName(result.constraint)} ${result.subject}`}
    >
      <header className="flex items-start justify-between gap-3 px-4 pt-4 pb-3">
        <div className="min-w-0">
          <h3 className="text-lg leading-tight font-bold tracking-[-0.015em] font-stretch-semi-condensed">
            {constraintName(result.constraint)}
          </h3>
          <p className="mt-0.5 font-mono text-xs text-muted-foreground">{result.subject}</p>
        </div>
        <StatusTag tone={tone} className="shrink-0">
          {STATUS_LABEL[result.status]}
        </StatusTag>
      </header>
      <div className="flex flex-1 flex-col gap-4 px-4 pb-4">
        {result.steps.length ? (
          <div
            className="overflow-x-auto rounded-sm border border-border"
            tabIndex={0}
            aria-label={`${result.constraint} arithmetic steps`}
          >
            <table className="w-full min-w-[22rem] text-left text-sm">
              <thead className="bg-muted/60 text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-2.5 py-1.5 font-medium">
                    Step
                  </th>
                  <th scope="col" className="px-2.5 py-1.5 font-medium">
                    Calculation
                  </th>
                  <th scope="col" className="px-2.5 py-1.5 text-right font-medium">
                    Value
                  </th>
                </tr>
              </thead>
              <tbody>
                {result.steps.map((step, index) => (
                  <tr
                    key={`${step.label}-${index}`}
                    className={cn(
                      'border-t border-border align-baseline',
                      index === result.steps.length - 1 && 'bg-muted/40 font-semibold',
                    )}
                  >
                    <th scope="row" className="px-2.5 py-1.5 font-medium whitespace-nowrap">
                      {step.label}
                    </th>
                    <td className="px-2.5 py-1.5 font-mono text-xs break-words whitespace-normal text-muted-foreground">
                      {step.expression}
                    </td>
                    <td className="px-2.5 py-1.5 text-right font-mono whitespace-nowrap tabular-nums [overflow-wrap:normal]">
                      {step.value}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No arithmetic was evaluated.</p>
        )}
        <p className="text-sm leading-6 font-medium">{result.detail}</p>
        {result.consumed_by.length > 0 && (
          <p className="text-sm">
            <span className="font-semibold">Consumed by:</span> {result.consumed_by.join(', ')}
          </p>
        )}
        {result.pending_review_fact_ids.length > 0 && (
          <div>
            <p className="mb-1.5 text-xs font-semibold text-limit-foreground">
              Pending review evidence
            </p>
            <EvidenceList ids={result.pending_review_fact_ids} onOpen={onOpenFact} />
          </div>
        )}
        <div className="mt-auto border-t border-border pt-3">
          <p className="mb-1.5 text-xs font-medium text-muted-foreground">Evidence</p>
          <EvidenceList ids={result.fact_ids} onOpen={onOpenFact} />
        </div>
      </div>
    </article>
  )
}
