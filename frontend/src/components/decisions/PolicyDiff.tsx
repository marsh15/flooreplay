import { ArrowRight } from 'lucide-react'
import type { PolicyChange } from '@/lib/decisions-types'

function show(value: unknown) {
  if (value === null) return '—'
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}

export function PolicyDiff({ changes }: { changes: PolicyChange[] }) {
  if (!changes.length) return <p className="text-sm text-muted-foreground">No parameter changes.</p>
  return (
    <div
      className="relative overflow-x-auto rounded-sm border border-border bg-card"
      tabIndex={0}
      aria-label="Policy parameter changes"
    >
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead className="border-b border-border bg-muted/60 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Parameter
            </th>
            <th scope="col" className="w-48 px-3 py-2.5 text-right font-medium">
              Current
            </th>
            <th scope="col" className="w-8 px-0 py-2.5">
              <span className="sr-only">changes to</span>
            </th>
            <th scope="col" className="w-56 px-3 py-2.5 font-medium">
              Candidate
            </th>
          </tr>
        </thead>
        <tbody>
          {changes.map((change) => (
            <tr key={change.path} className="border-t border-border align-middle first:border-t-0">
              <th scope="row" className="px-4 py-3 font-mono text-xs font-normal">
                {change.path}
              </th>
              <td className="px-3 py-3 text-muted-foreground tabular-nums">
                {show(change.before)}
              </td>
              <td className="px-0 py-3 text-muted-foreground">
                <ArrowRight aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
              </td>
              <td className="px-3 py-3 font-semibold tabular-nums">{show(change.after)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
