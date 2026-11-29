import { EvidenceList, StatusTag } from '@/components/board'
import { cn } from '@/lib/utils'
import type { GateResult, GateState } from '@/lib/decisions-types'

const LABEL: Record<GateState, string> = {
  READY: 'Evidence ready',
  STALE: 'Evidence stale',
  INCOMPLETE: 'Evidence incomplete',
  CONFLICTING: 'Conflicting evidence',
}

const SUMMARY: Record<GateState, string> = {
  READY: 'Required evidence is usable at this cutoff.',
  STALE: 'Some evidence is older than the policy allows at this cutoff.',
  INCOMPLETE: 'Some required evidence is missing at this cutoff.',
  CONFLICTING: 'Sources disagree. The engine cannot recommend acceptance until this is resolved.',
}

const HEAD_TONES: Record<GateState, string> = {
  READY: 'bg-success text-success-foreground border-success-border',
  STALE: 'bg-limit text-limit-foreground border-limit-border',
  INCOMPLETE: 'bg-limit text-limit-foreground border-limit-border',
  CONFLICTING: 'bg-danger text-danger-foreground border-danger-border',
}

function tone(state: GateState) {
  if (state === 'READY') return 'success' as const
  if (state === 'CONFLICTING') return 'danger' as const
  return 'limit' as const
}

type Finding = GateResult['findings'][number]

interface FindingGroup {
  key: string
  first: Finding
  entities: string[]
  factIds: string[]
}

/**
 * Findings that share a rule, state and detail are listed once with every entity they cover.
 * Nothing is hidden: each entity and fact ID stays on the page.
 */
function groupFindings(findings: Finding[]): FindingGroup[] {
  const groups = new Map<string, FindingGroup>()
  for (const finding of findings) {
    const key = [finding.code, finding.state, finding.rule_id ?? '', finding.detail].join('\u0000')
    const group = groups.get(key)
    if (group) {
      if (!group.entities.includes(finding.entity_key)) group.entities.push(finding.entity_key)
      for (const id of finding.fact_ids) if (!group.factIds.includes(id)) group.factIds.push(id)
    } else {
      groups.set(key, {
        key,
        first: finding,
        entities: [finding.entity_key],
        factIds: [...finding.fact_ids],
      })
    }
  }
  return [...groups.values()]
}

function sentence(code: string) {
  const words = code.replaceAll('_', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

export function GateBanner({
  gate,
  onOpenFact,
}: {
  gate: GateResult
  onOpenFact: (id: string) => void
}) {
  const groups = groupFindings(gate.findings)
  return (
    <div className="overflow-hidden rounded-sm border border-border bg-card">
      <div
        className={cn(
          'flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3',
          HEAD_TONES[gate.state],
        )}
      >
        <StatusTag tone={tone(gate.state)} className="bg-card/70">
          {LABEL[gate.state]}
        </StatusTag>
        <span className="font-mono text-xs font-semibold">{gate.state}</span>
        <span className="text-sm">{SUMMARY[gate.state]}</span>
        {gate.findings.length > 0 && (
          <span className="ml-auto text-xs font-medium tabular-nums">
            {gate.findings.length} {gate.findings.length === 1 ? 'finding' : 'findings'}
            {groups.length !== gate.findings.length &&
              ` · ${groups.length} ${groups.length === 1 ? 'rule' : 'rules'}`}
          </span>
        )}
      </div>
      {groups.length ? (
        <ul className="divide-y divide-border" aria-label="Gate findings">
          {groups.map(({ key, first, entities, factIds }) => (
            <li
              key={key}
              className="grid gap-x-6 gap-y-3 px-4 py-4 md:grid-cols-[minmax(0,15rem)_1fr]"
            >
              <div className="space-y-1.5">
                <p className="font-semibold">{sentence(first.code)}</p>
                <StatusTag tone={tone(first.state)}>{LABEL[first.state]}</StatusTag>
                {first.rule_id && (
                  <p className="text-xs text-muted-foreground">
                    Rule: <span className="font-mono">{first.rule_id}</span>
                  </p>
                )}
              </div>
              <div className="min-w-0 space-y-3">
                <p className="text-sm leading-6">{first.detail}</p>
                <div className="text-xs text-muted-foreground">
                  <p className="mb-1">
                    {entities.length === 1 ? 'Entity' : `Entities (${entities.length})`}:
                  </p>
                  <p className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-foreground/80">
                    {entities.map((entity) => (
                      <span key={entity}>{entity}</span>
                    ))}
                  </p>
                </div>
                <EvidenceList ids={factIds} onOpen={onOpenFact} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 py-3 text-sm text-muted-foreground">No gate findings.</p>
      )}
    </div>
  )
}
