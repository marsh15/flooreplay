import { useEffect, useMemo } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { formatInstant } from '@/lib/status'
import { useReturnFocus } from '@/lib/useReturnFocus'
import { cn } from '@/lib/utils'
import type { FactView } from '@/lib/decisions-types'

function chainFor(selectedId: string, facts: FactView[]) {
  const byId = new Map(facts.map((fact) => [fact.id, fact]))
  const selected = byId.get(selectedId)
  if (!selected) return []
  const connected = new Set([selected.id])
  let changed = true
  while (changed) {
    changed = false
    for (const fact of facts) {
      if (
        (fact.supersedes_id && connected.has(fact.supersedes_id)) ||
        (fact.supersedes_id && connected.has(fact.id))
      ) {
        if (!connected.has(fact.id)) {
          connected.add(fact.id)
          changed = true
        }
        if (fact.supersedes_id && !connected.has(fact.supersedes_id)) {
          connected.add(fact.supersedes_id)
          changed = true
        }
      }
    }
  }
  return [...connected]
    .map((id) => byId.get(id))
    .filter((fact): fact is FactView => Boolean(fact))
    .sort(
      (left, right) =>
        left.known_at.localeCompare(right.known_at) || left.id.localeCompare(right.id),
    )
}

export function FactDrawer({
  factId,
  facts,
  onClose,
}: {
  factId: string | null
  facts: FactView[]
  onClose: () => void
}) {
  const fact = facts.find((item) => item.id === factId)
  const chain = useMemo(() => (factId ? chainFor(factId, facts) : []), [factId, facts])
  const onCloseAutoFocus = useReturnFocus(factId !== null)
  useEffect(() => {
    if (factId) document.querySelector<HTMLElement>('[data-slot="dialog-title"]')?.focus()
  }, [factId])
  return (
    <Dialog
      open={factId !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="max-h-[85dvh] overflow-y-auto rounded-sm sm:max-w-2xl"
        aria-describedby="fact-drawer-description"
        onCloseAutoFocus={onCloseAutoFocus}
      >
        <DialogHeader>
          <DialogTitle tabIndex={-1}>Fact details</DialogTitle>
          <DialogDescription id="fact-drawer-description">
            Source record and its valid-time and knowledge-time history.
          </DialogDescription>
        </DialogHeader>
        {fact ? (
          <div className="space-y-5">
            <dl className="grid min-w-0 gap-px overflow-hidden rounded-sm border border-border bg-border text-sm sm:grid-cols-2">
              <div className="bg-card px-3 py-2.5">
                <dt className="text-xs font-medium text-muted-foreground">Fact ID</dt>
                <dd className="mt-0.5 font-mono text-xs break-all">{fact.id}</dd>
              </div>
              <div className="bg-card px-3 py-2.5">
                <dt className="text-xs font-medium text-muted-foreground">Kind</dt>
                <dd className="mt-0.5">{fact.kind}</dd>
              </div>
              <div className="bg-card px-3 py-2.5">
                <dt className="text-xs font-medium text-muted-foreground">Entity</dt>
                <dd className="mt-0.5 font-mono text-xs break-all">{fact.entity_key}</dd>
              </div>
              <div className="bg-card px-3 py-2.5">
                <dt className="text-xs font-medium text-muted-foreground">Source</dt>
                <dd className="mt-0.5">{fact.source}</dd>
              </div>
              <div className="bg-card px-3 py-2.5">
                <dt className="text-xs font-medium text-muted-foreground">Valid from</dt>
                <dd className="mt-0.5">{formatInstant(fact.valid_from)}</dd>
              </div>
              <div className="bg-card px-3 py-2.5">
                <dt className="text-xs font-medium text-muted-foreground">Valid to</dt>
                <dd className="mt-0.5">
                  {fact.valid_to ? formatInstant(fact.valid_to) : 'Open interval'}
                </dd>
              </div>
              <div className="bg-card px-3 py-2.5">
                <dt className="text-xs font-medium text-muted-foreground">Known at</dt>
                <dd className="mt-0.5">{formatInstant(fact.known_at)}</dd>
              </div>
              <div className="bg-card px-3 py-2.5">
                <dt className="text-xs font-medium text-muted-foreground">Source artifact</dt>
                <dd className="mt-0.5 font-mono text-xs break-all">
                  {fact.artifact_id ?? 'Not linked'}
                </dd>
              </div>
            </dl>
            <section aria-labelledby="fact-payload-heading" className="space-y-2">
              <h3 id="fact-payload-heading" className="text-sm font-semibold">
                Payload
              </h3>
              <pre className="overflow-x-auto rounded-sm border border-border bg-muted/40 p-3 font-mono text-xs leading-5">
                {JSON.stringify(fact.payload, null, 2)}
              </pre>
            </section>
            <section aria-labelledby="supersession-heading" className="space-y-2">
              <h3 id="supersession-heading" className="text-sm font-semibold">
                Supersession chain
              </h3>
              {chain.length > 0 ? (
                <ol className="relative space-y-3 pl-5 before:absolute before:top-2 before:bottom-2 before:left-[0.3125rem] before:w-px before:bg-border">
                  {chain.map((item) => (
                    <li
                      key={item.id}
                      className={cn(
                        'relative flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm',
                        item.id === fact.id && 'font-medium',
                      )}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute top-1.5 -left-5 size-2.5 rounded-full border-2',
                          item.id === fact.id
                            ? 'border-primary bg-primary'
                            : 'border-zinc-400 bg-card',
                        )}
                      />
                      <span className="font-mono text-xs">{item.id}</span>
                      <span className="text-muted-foreground">{formatInstant(item.known_at)}</span>
                      {item.id === fact.id && <strong>(selected)</strong>}
                      {item.supersedes_id && (
                        <span>
                          Supersedes <span className="font-mono text-xs">{item.supersedes_id}</span>
                        </span>
                      )}
                      {chain.some((candidate) => candidate.supersedes_id === item.id) && (
                        <span>Superseded by a later fact in this chain</span>
                      )}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="text-sm text-muted-foreground">
                  No linked supersession history is available.
                </p>
              )}
            </section>
          </div>
        ) : (
          <p role="status">This fact is unavailable in the current snapshot.</p>
        )}
        <div className="flex justify-end">
          <Button variant="outline" onClick={onClose}>
            Close fact details
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
