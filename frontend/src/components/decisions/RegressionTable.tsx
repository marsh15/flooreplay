import { ArrowRight } from 'lucide-react'
import { StatusTag, type Tone } from '@/components/board'
import { cn } from '@/lib/utils'
import type { RegressionRun } from '@/lib/decisions-types'

type Classification = RegressionRun['cases'][number]['classification']

function classificationTone(classification: Classification): Tone {
  if (classification === 'REGRESSION') return 'danger'
  if (classification === 'FIXED') return 'success'
  if (classification === 'NOT_COMPARABLE') return 'limit'
  return 'neutral'
}

function Verdict({ value }: { value: string | null }) {
  if (value === null) return <span className="text-xs text-muted-foreground">Not evaluated</span>
  return (
    <span
      className={cn(
        'font-mono text-xs font-semibold',
        value === 'FAIL' ? 'text-danger-foreground' : 'text-foreground',
      )}
    >
      {value}
    </span>
  )
}

const SUMMARY: { label: string; match: (c: Classification) => boolean; dot?: string }[] = [
  { label: 'Cases', match: () => true },
  { label: 'Fixed', match: (c) => c === 'FIXED', dot: 'bg-[oklch(0.6_0.13_155)]' },
  { label: 'Regressed', match: (c) => c === 'REGRESSION', dot: 'bg-[oklch(0.58_0.2_27)]' },
  { label: 'Unchanged', match: (c) => c.startsWith('UNCHANGED'), dot: 'bg-zinc-400' },
  { label: 'Not comparable', match: (c) => c === 'NOT_COMPARABLE', dot: 'bg-[oklch(0.7_0.15_75)]' },
]

export function RegressionTable({ run }: { run: RegressionRun }) {
  return (
    <div className="space-y-4">
      <dl className="ledger grid grid-cols-2 gap-px overflow-hidden rounded-sm border-2 border-foreground bg-border sm:grid-cols-5">
        {SUMMARY.map(({ label, match, dot }) => (
          <div key={label} className="bg-card px-4 py-3 max-sm:last:col-span-2">
            <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              {dot && <span aria-hidden="true" className={cn('size-1.5 rounded-full', dot)} />}
              {label}
            </dt>
            <dd className="mt-1 text-3xl leading-none font-bold tabular-nums font-stretch-semi-condensed">
              {run.cases.filter((item) => match(item.classification)).length}
            </dd>
          </div>
        ))}
      </dl>
      <div
        // relative: the visually hidden header text is absolutely positioned and must scroll with it
        className="relative overflow-x-auto rounded-sm border border-border bg-card"
        tabIndex={0}
        aria-label="Regression cases"
      >
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead className="border-b border-border bg-muted/60 text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Case
              </th>
              <th scope="col" className="w-32 px-3 py-2.5 text-right font-medium">
                Baseline verdict
              </th>
              <th scope="col" className="w-8 px-0 py-2.5 font-medium">
                <span className="sr-only">changes to</span>
              </th>
              <th scope="col" className="w-36 px-3 py-2.5 font-medium">
                Candidate verdict
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Classification
              </th>
            </tr>
          </thead>
          <tbody>
            {run.cases.map((item) => (
              <tr
                key={item.case_id}
                className={cn(
                  'border-t border-border align-middle first:border-t-0',
                  item.classification === 'REGRESSION' && 'bg-danger/60',
                )}
              >
                <th scope="row" className="px-4 py-3 font-normal">
                  <span className="block font-medium">{item.title}</span>
                  <span className="font-mono text-xs text-muted-foreground">{item.case_id}</span>
                </th>
                <td className="px-3 py-3 text-right">
                  <Verdict value={item.baseline} />
                </td>
                <td className="px-0 py-3 text-muted-foreground">
                  <ArrowRight aria-hidden="true" className="mx-auto size-3.5" strokeWidth={1.8} />
                </td>
                <td className="px-3 py-3">
                  <Verdict value={item.candidate} />
                </td>
                <td className="px-4 py-3">
                  <StatusTag tone={classificationTone(item.classification)}>
                    {item.classification.replaceAll('_', ' ')}
                  </StatusTag>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="font-mono text-xs break-all text-muted-foreground">
        {run.complete ? 'Complete stored run' : 'Run is incomplete'} · suite {run.suite_digest} ·
        engine {run.engine_version}
      </p>
    </div>
  )
}
