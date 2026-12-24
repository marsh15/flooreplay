import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import decision from './fixtures/decisions/ready-decision.json' with { type: 'json' }
import timeline from './fixtures/decisions/timeline.json' with { type: 'json' }

test('knowledge scrubber uses IST, updates the exact cutoff and supports keyboard endpoints', async ({
  page,
}) => {
  const policies: string[] = []
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/api/v1/decisions', '')
    if (path === '/orders/POLO-221/timeline') return route.fulfill({ json: timeline })
    if (path === '/orders/POLO-221') {
      const policy = url.searchParams.get('policy')
      if (policy) policies.push(policy)
      return route.fulfill({
        json: { ...decision, cutoff: url.searchParams.get('cutoff') ?? decision.cutoff },
      })
    }
    return route.fulfill({ status: 503, json: { message: 'Unavailable in timeline test' } })
  })

  await page.goto(
    '/orders/POLO-221/timeline?cutoff=2026-10-22T04%3A06%3A00Z&policy=policy-candidate',
  )
  await expect(page.getByRole('heading', { name: /Timeline.*POLO-221/ })).toBeVisible()
  const scrubber = page.getByRole('slider', { name: 'Knowledge-time cutoff' })
  await expect(scrubber).toHaveValue('2')
  await expect.poll(() => policies).toContain('policy-candidate')
  await expect(page.getByText(/22 Oct, 2026, 09:36:00 IST/).first()).toBeVisible()
  await scrubber.focus()
  await page.keyboard.press('End')
  await expect(scrubber).toHaveValue('3')
  await expect(page).toHaveURL(/cutoff=2026-10-22T04%3A07%3A00Z.*policy=policy-candidate/)
  await page.keyboard.press('Home')
  await expect(scrubber).toHaveValue('0')
  await page.keyboard.press('ArrowRight')
  await expect(scrubber).toHaveValue('1')
  const axe = await new AxeBuilder({ page }).analyze()
  expect(axe.violations).toEqual([])
})

test('timeline pages older evidence and distinguishes events a microsecond apart', async ({
  page,
}) => {
  const earlier = '2026-10-22T04:06:00.123456Z'
  const later = '2026-10-22T04:06:00.123457Z'
  const first = { ...timeline.events[0], known_at: earlier, fact_id: 'first-microsecond' }
  const second = { ...timeline.events[0], known_at: later, fact_id: 'second-microsecond' }
  const queries: URLSearchParams[] = []
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname.endsWith('/orders/POLO-221/timeline')) {
      const before = url.searchParams.get('before')
      queries.push(url.searchParams)
      return route.fulfill({
        json: before
          ? { knowledge_times: [earlier], events: [first] }
          : { knowledge_times: [later], events: [second], next_before: second },
      })
    }
    if (url.pathname.endsWith('/orders/POLO-221')) {
      queries.push(url.searchParams)
      return route.fulfill({ json: decision })
    }
    return route.fulfill({ status: 503, json: {} })
  })
  await page.goto(
    `/orders/POLO-221/timeline?${new URLSearchParams({ cutoff: earlier, policy: 'historical' })}`,
  )
  await page.getByRole('button', { name: 'Load earlier events' }).click()
  await expect(page.getByRole('button', { name: 'Open fact first-microsecond' })).toBeVisible()
  await expect(page.getByRole('slider', { name: 'Knowledge-time cutoff' })).toHaveValue('0')
  await page.getByRole('button', { name: 'Open fact second-microsecond' }).click()
  // The fact drawer is modal, so the slider behind it leaves the accessibility tree.
  await expect(
    page.getByRole('slider', { name: 'Knowledge-time cutoff', includeHidden: true }),
  ).toHaveValue('1')
  await expect
    .poll(() =>
      queries.some(
        (q) => q.get('policy') === 'historical' && q.get('before_id') === second.fact_id,
      ),
    )
    .toBe(true)
  await expect
    .poll(() =>
      queries.some((q) => q.get('cutoff') === later && q.get('evidence') === second.fact_id),
    )
    .toBe(true)
})
