import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { formatInstant } from '@/lib/status'

/** Thumb width of the native range input, so ticks line up with thumb centres. */
const THUMB = '1rem'

export function KnowledgeScrubber({
  times,
  value,
  onChange,
}: {
  times: string[]
  value: number
  onChange: (index: number) => void
}) {
  const bounded = Math.max(0, Math.min(value, Math.max(0, times.length - 1)))
  const time = times[bounded]
  if (!time) return <p role="status">No knowledge times are available for this order.</p>
  const last = Math.max(1, times.length - 1)
  return (
    <div className="space-y-4 rounded-sm border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <label htmlFor="knowledge-time-scrubber" className="block text-sm font-semibold">
          Knowledge-time cutoff
        </label>
        <p className="text-xs text-muted-foreground tabular-nums">
          Event {bounded + 1} of {times.length}
        </p>
      </div>
      <p
        aria-live="polite"
        className="text-2xl leading-none font-bold tracking-[-0.02em] tabular-nums font-stretch-semi-condensed sm:text-[1.75rem]"
      >
        {formatInstant(time, true)}
      </p>
      <div className="flex items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={bounded === 0}
          aria-label="Earlier knowledge time"
          onClick={() => onChange(bounded - 1)}
        >
          <ChevronLeft strokeWidth={2} />
        </Button>
        <div className="relative min-w-40 flex-1">
          <input
            id="knowledge-time-scrubber"
            type="range"
            min={0}
            max={times.length - 1}
            step={1}
            value={bounded}
            aria-label="Knowledge-time cutoff"
            aria-valuetext={formatInstant(time, true)}
            onChange={(event) => onChange(Number(event.target.value))}
            className="relative z-10 block w-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
          />
          {times.length > 1 && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-full mt-1 h-2"
              style={{ marginInline: `calc(${THUMB} / 2)` }}
            >
              {times.map((item, index) => (
                <span
                  key={item}
                  className={cn(
                    'absolute top-0 h-2 w-px -translate-x-1/2',
                    index <= bounded ? 'bg-primary' : 'bg-zinc-300',
                  )}
                  style={{ left: `${(index / last) * 100}%` }}
                />
              ))}
            </div>
          )}
        </div>
        <Button
          type="button"
          variant="outline"
          size="icon"
          disabled={bounded >= times.length - 1}
          aria-label="Later knowledge time"
          onClick={() => onChange(bounded + 1)}
        >
          <ChevronRight strokeWidth={2} />
        </Button>
      </div>
      <p className="pt-1 text-xs text-muted-foreground">
        Use the arrow keys to move one event at a time. Home and End move to the earliest or latest
        knowledge time.
      </p>
    </div>
  )
}
