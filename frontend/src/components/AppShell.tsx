import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight, FlaskConical, Library, Activity, Shield } from 'lucide-react'
import { Link, useLocation } from 'react-router'
import { api } from '@/lib/api'
import { UsagePanel } from '@/components/Usage'
import { SignInControl, useAuth } from '@/components/Auth'
import { Limits } from '@/components/board'
import { cn } from '@/lib/utils'
import { ServerWake } from '@/components/ServerWake'

const NAV = [
  { to: '/', label: 'Order decisions', icon: Library },
  { to: '/lab', label: 'Replay lab', icon: FlaskConical },
  { to: '/review', label: 'Review queue', icon: Shield },
  { to: '/imports', label: 'Imports', icon: Activity },
]
// The earlier products stay reachable, but apart from the current order decision screens.
const EARLIER_VERSIONS = [
  { to: '/investigations', label: 'Shortfall investigations (v1)', icon: Library },
  { to: '/evaluation', label: 'Evaluation lab', icon: FlaskConical },
  { to: '/coverage', label: 'Coverage archive', icon: ArrowLeftRight },
]

export function AppShell({ children }: { children: React.ReactNode }) {
  const { pathname } = useLocation()
  const { user } = useAuth()
  const navigation = NAV
  // Account administration sits beside the account, apart from the order workflow.
  const accountLinks = [
    ...(user ? [{ to: '/workspaces', label: 'Workspaces', icon: Shield }] : []),
    ...(user?.role === 'owner' ? [{ to: '/operations', label: 'Operations', icon: Activity }] : []),
  ]
  const isDemo = pathname === '/demo'
  const isArchive = pathname === '/coverage' || pathname.startsWith('/coverage/')
  const capabilities = useQuery({
    queryKey: ['capabilities', user?.id ?? 'public'],
    queryFn: api.capabilities,
    staleTime: 60_000,
    enabled: !isDemo,
  })
  const isActive = (to: string) =>
    to === '/'
      ? pathname === '/' || pathname.startsWith('/orders/')
      : to === '/investigations'
        ? pathname === to || pathname.startsWith(`${to}/`) || pathname.startsWith('/incidents/')
        : pathname === to || pathname.startsWith(`${to}/`)
  const navLink = ({ to, label, icon: Icon }: (typeof NAV)[number]) => {
    const active = isActive(to)
    return (
      <Link
        key={to}
        to={to}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'nav-link relative flex min-h-11 shrink-0 items-center gap-2 px-3 text-sm font-semibold whitespace-nowrap',
          active ? 'text-board-foreground' : 'text-board-muted hover:text-board-foreground',
        )}
      >
        <Icon
          aria-hidden="true"
          className={cn('hidden size-4 md:block', active ? 'text-[oklch(0.78_0.12_262)]' : '')}
          strokeWidth={1.8}
        />
        {label}
        <span
          aria-hidden="true"
          className={cn(
            'absolute inset-x-3 bottom-0 h-0.5 rounded-full bg-board-foreground transition-opacity',
            active ? 'opacity-100' : 'opacity-0',
          )}
        />
      </Link>
    )
  }
  const earlierLink = ({ to, label }: (typeof NAV)[number]) => {
    const active = isActive(to)
    return (
      <Link
        key={to}
        to={to}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'nav-link flex min-h-9 shrink-0 items-center rounded-sm px-2 text-xs font-medium whitespace-nowrap',
          active
            ? 'bg-board-foreground/12 text-board-foreground'
            : 'text-board-muted hover:bg-board-foreground/8 hover:text-board-foreground',
        )}
      >
        {label}
      </Link>
    )
  }
  return (
    <div className="app-shell flex min-h-[100dvh] flex-col">
      <a href="#main-content" className="skip-link">
        Skip to content
      </a>
      <header className="app-header bg-board text-board-foreground">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 gap-y-1 px-4 pt-3 sm:px-6 lg:px-8">
          <Link to="/" className="flex shrink-0 items-center gap-3 rounded-sm pb-2">
            <span
              aria-hidden="true"
              className="flex size-9 items-center justify-center rounded-sm bg-primary text-primary-foreground shadow-[inset_0_1px_0_oklch(1_0_0/0.25),0_1px_2px_oklch(0_0_0/0.4)]"
            >
              <ArrowLeftRight size={18} strokeWidth={1.8} />
            </span>
            <span>
              <span className="block text-xl leading-tight font-bold tracking-[-0.02em] font-stretch-semi-condensed">
                FloorReplay
              </span>
              <span className="block text-xs text-board-muted">
                {user ? 'Private order decisions' : 'Synthetic manufacturing data'}
              </span>
            </span>
          </Link>
          <div className="ml-auto flex flex-wrap items-center gap-x-1 gap-y-2 pb-2">
            {!isDemo &&
              accountLinks.map(({ to, label }) => (
                <Link
                  key={to}
                  to={to}
                  aria-current={isActive(to) ? 'page' : undefined}
                  className={cn(
                    'nav-link flex min-h-9 items-center rounded-sm px-2.5 text-sm font-medium',
                    isActive(to)
                      ? 'bg-board-foreground/12 text-board-foreground'
                      : 'text-board-muted hover:bg-board-foreground/8 hover:text-board-foreground',
                  )}
                >
                  {label}
                </Link>
              ))}
            {!isDemo && accountLinks.length > 0 && (
              <span aria-hidden="true" className="mx-2 h-5 w-px bg-rule" />
            )}
            {isDemo ? (
              <span className="text-sm font-medium text-board-muted">Isolated simulation</span>
            ) : (
              <SignInControl />
            )}
            {!isDemo && capabilities.isError && (
              <span
                className="hidden max-w-28 text-xs text-danger-border lg:block"
                title={capabilities.error.message}
              >
                Capabilities unavailable
              </span>
            )}
          </div>
          <nav
            className="flex w-full flex-col border-t border-rule lg:flex-row lg:items-center"
            aria-label="Primary"
          >
            <div className="nav-scroll -mx-1 flex min-w-0 items-center overflow-x-auto">
              {navigation.map(navLink)}
            </div>
            <div className="nav-scroll -mx-1 flex min-w-0 items-center gap-0.5 overflow-x-auto border-t border-rule py-1 lg:mx-0 lg:ml-auto lg:border-t-0 lg:border-l lg:py-0 lg:pl-3">
              <span className="shrink-0 px-2 text-xs text-board-muted/80">Earlier versions</span>
              {EARLIER_VERSIONS.map(earlierLink)}
            </div>
          </nav>
        </div>
      </header>
      <ServerWake />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-7 sm:px-6 sm:py-10 lg:px-8"
      >
        {!isDemo && <UsagePanel />}
        {isArchive && (
          <Limits tone="neutral" className="mb-6 print:hidden">
            <strong>Archive.</strong> The older operator-coverage workbench remains an archived
            engineering demonstration. The current product is the order decisions workbench.
          </Limits>
        )}
        {children}
      </main>
      <footer className="mx-auto w-full max-w-6xl px-4 pt-8 pb-6 sm:px-6 lg:px-8">
        <p className="max-w-3xl border-t border-border pt-4 text-xs leading-5 text-muted-foreground">
          FloorReplay is an unofficial engineering exploration. Public examples use synthetic data.
          It is not affiliated with Genorai and has not been validated in a real factory.
        </p>
      </footer>
    </div>
  )
}
