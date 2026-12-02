import { useEffect, useState } from 'react'
import { API_BASE, HOSTED_API } from '@/lib/http'

type WakeState = 'checking' | 'waking' | 'ready' | 'unavailable'

const NOTICE_DELAY_MS = 2_500
const RETRY_DELAY_MS = 3_000
const WAKE_DEADLINE_MS = 120_000

/**
 * The hosted demo API sleeps when idle. Tell the visitor why the first load is slow
 * instead of leaving them on a spinner or an early timeout.
 */
export function ServerWake() {
  const [state, setState] = useState<WakeState>(HOSTED_API ? 'checking' : 'ready')

  useEffect(() => {
    if (!HOSTED_API) return
    let active = true
    const controller = new AbortController()
    const startedAt = Date.now()
    const notice = window.setTimeout(() => {
      if (active) setState((current) => (current === 'checking' ? 'waking' : current))
    }, NOTICE_DELAY_MS)
    const deadline = window.setTimeout(() => controller.abort(), WAKE_DEADLINE_MS)

    async function waitForApi() {
      // A waking host may hold the request or answer with a gateway error; keep asking until the deadline.
      while (active && Date.now() - startedAt < WAKE_DEADLINE_MS) {
        try {
          const response = await fetch(`${API_BASE}/health/live`, {
            signal: controller.signal,
            cache: 'no-store',
          })
          if (response.ok) return true
        } catch {
          if (controller.signal.aborted) return false
        }
        await new Promise((resolve) => window.setTimeout(resolve, RETRY_DELAY_MS))
      }
      return false
    }

    void waitForApi().then((ready) => {
      window.clearTimeout(notice)
      window.clearTimeout(deadline)
      if (active) setState(ready ? 'ready' : 'unavailable')
    })
    return () => {
      active = false
      controller.abort()
      window.clearTimeout(notice)
      window.clearTimeout(deadline)
    }
  }, [])

  if (state !== 'waking' && state !== 'unavailable') return null
  return (
    <div role="status" className="border-b border-border bg-muted text-sm text-foreground">
      <p className="mx-auto max-w-6xl px-4 py-2 sm:px-6 lg:px-8">
        {state === 'waking'
          ? 'Starting the demo server. The free host sleeps when idle, so the first load can take about a minute.'
          : 'The demo server did not respond. Reload the page to try again.'}
      </p>
    </div>
  )
}
