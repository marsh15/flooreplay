/**
 * Production-board primitives shared across screens: ruled sections, evidence
 * ID chips, status tags, limit callouts, ledger figures and form controls.
 * Every status carries its own text; color only supplements it.
 */

import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export function sectionId(title: string) {
  return title.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')
}

export function PageHeader({
  title,
  children,
  actions,
  className,
}: {
  title: ReactNode
  children?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <header className={cn('border-b-2 border-foreground pb-6', className)}>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <h1 className="max-w-3xl text-[2rem] leading-[1.05] font-bold tracking-[-0.025em] font-stretch-semi-condensed sm:text-[2.75rem]">
            {title}
          </h1>
          {children}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  )
}

export function Section({
  title,
  detail,
  children,
  className,
}: {
  title: string
  detail?: string
  children: ReactNode
  className?: string
}) {
  return (
    <section id={sectionId(title)} className={cn('scroll-mt-16 space-y-4', className)}>
      <div className="border-t-2 border-foreground pt-3">
        <h2 className="text-[1.375rem] leading-tight font-bold tracking-[-0.02em] font-stretch-semi-condensed">
          {title}
        </h2>
        {detail && <p className="mt-1 max-w-3xl text-sm text-muted-foreground">{detail}</p>}
      </div>
      {children}
    </section>
  )
}

export function EvidenceLink({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      onClick={() => onOpen(id)}
      className="evidence-link inline-flex max-w-full items-center rounded-sm text-left wrap-anywhere border border-input bg-card px-1.5 py-0.5 font-mono text-xs text-foreground underline-offset-2 hover:underline focus-visible:outline-2"
    >
      {id}
    </button>
  )
}

export function EvidenceList({ ids, onOpen }: { ids: string[]; onOpen: (id: string) => void }) {
  return ids.length ? (
    <span className="flex flex-wrap gap-1">
      {ids.map((id) => (
        <EvidenceLink key={id} id={id} onOpen={onOpen} />
      ))}
    </span>
  ) : (
    <span className="text-xs text-muted-foreground">None recorded</span>
  )
}

export type Tone = 'neutral' | 'limit' | 'danger' | 'success' | 'info'

const DOT_TONES: Record<Tone, string> = {
  neutral: 'bg-zinc-400',
  limit: 'bg-[oklch(0.7_0.15_75)]',
  danger: 'bg-[oklch(0.58_0.2_27)]',
  success: 'bg-[oklch(0.6_0.13_155)]',
  info: 'bg-primary',
}

const TAG_TONES: Record<Tone, string> = {
  neutral: 'border-border bg-secondary text-secondary-foreground',
  limit: 'border-limit-border bg-limit text-limit-foreground',
  danger: 'border-danger-border bg-danger text-danger-foreground',
  success: 'border-success-border bg-success text-success-foreground',
  info: 'border-info-border bg-info text-info-foreground',
}

export function StatusTag({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: Tone
  children: ReactNode
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-xs font-semibold whitespace-nowrap',
        TAG_TONES[tone],
        className,
      )}
    >
      <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', DOT_TONES[tone])} />
      {children}
    </span>
  )
}

/** Evidence limits and cautions, shown inline and never collapsed. */
export function Limits({
  tone = 'limit',
  children,
  className,
  role,
}: {
  tone?: Tone
  children: ReactNode
  className?: string
  role?: 'alert' | 'status'
}) {
  return (
    <div
      role={role}
      className={cn('rounded-sm border px-3 py-2.5 text-sm leading-6', TAG_TONES[tone], className)}
    >
      {children}
    </div>
  )
}

/** A ruled ledger row: ink frame, hairline dividers, cells that wrap on narrow screens. */
export function Ledger({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <dl
      className={cn(
        'ledger grid gap-px overflow-hidden rounded-sm border-2 border-foreground bg-border',
        className,
      )}
    >
      {children}
    </dl>
  )
}

/** A compact ledger cell for a status or short value rather than a large figure. */
export function LedgerCell({
  label,
  children,
  note,
  className,
}: {
  label: string
  children: ReactNode
  note?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('min-w-0 bg-card px-4 py-3', className)}>
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="mt-1.5 min-w-0">
        <div className="text-[1.0625rem] leading-snug font-semibold">{children}</div>
        {note && <div className="mt-1 text-xs text-muted-foreground">{note}</div>}
      </dd>
    </div>
  )
}

/** One cell of a ruled ledger row: a label, a figure and its unit or status text. */
export function BoardStat({
  label,
  value,
  note,
  tone = 'neutral',
}: {
  label: string
  value: ReactNode
  note?: ReactNode
  tone?: Tone
}) {
  const limit = tone === 'limit'
  return (
    <div className={cn('px-5 py-4', limit && 'bg-limit')}>
      <dt
        className={cn(
          'text-sm font-medium',
          limit ? 'text-limit-foreground' : 'text-muted-foreground',
        )}
      >
        {label}
      </dt>
      <dd className="mt-2 flex flex-wrap items-baseline gap-x-2">
        <span
          className={cn(
            'text-5xl leading-none font-bold font-stretch-semi-condensed tabular-nums',
            limit && 'text-limit-foreground',
          )}
        >
          {value}
        </span>
        {note && (
          <span
            className={cn('text-sm', limit ? 'text-limit-foreground' : 'text-muted-foreground')}
          >
            {note}
          </span>
        )}
      </dd>
    </div>
  )
}

export function NativeSelect({ className, ...props }: ComponentProps<'select'>) {
  return (
    <select
      className={cn(
        'h-10 rounded-md border border-input bg-card px-3 text-sm focus-visible:outline-2',
        className,
      )}
      {...props}
    />
  )
}

export function FieldLabel({ className, ...props }: ComponentProps<'label'>) {
  return (
    <label
      className={cn('mb-1 block text-sm font-medium text-muted-foreground', className)}
      {...props}
    />
  )
}
