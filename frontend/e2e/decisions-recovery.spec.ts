import { readFileSync, writeFileSync } from 'node:fs'

import { expect, test, type Page } from '@playwright/test'

import decision from './fixtures/decisions/ready-decision.json' with { type: 'json' }
import imports from './fixtures/decisions/imports.json' with { type: 'json' }
import lab from './fixtures/decisions/lab.json' with { type: 'json' }
import orders from './fixtures/decisions/orders.json' with { type: 'json' }
import review from './fixtures/decisions/review.json' with { type: 'json' }
import timeline from './fixtures/decisions/timeline.json' with { type: 'json' }

type Answer = { status?: number; json: unknown } | undefined

/** What a person sees when something fails, is out of date, or has to be tried again. */
async function mock(page: Page, answer: (path: string, url: URL, method: string) => Answer) {
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url())
    const found = answer(url.pathname.replace('/api/v1', ''), url, route.request().method())
    if (found) return route.fulfill(found)
    if (url.pathname.endsWith('/auth/login'))
      return route.fulfill({
        json: {
          token: 'synthetic',
          user: { id: 'owner', username: 'owner', display_name: 'Owner', role: 'owner' },
        },
      })
    if (url.pathname.endsWith('/workspaces'))
      return route.fulfill({
        json: {
          items: ['ws-a', 'ws-b'].map((id) => ({
            id,
            name: id,
            visibility: 'private',
            role: 'owner',
          })),
        },
      })
    return route.fulfill({ status: 404, json: { code: 'UNKNOWN', message: 'Unexpected request' } })
  })
}

async function signIn(page: Page) {
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByLabel('Username').fill('owner')
  await page.getByLabel('Password').fill('synthetic-password')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()
}

const CSV = 'lot_id,fabric_quality,colour,qty\nL-221,SJ180,NAVY,4000\n'

async function fillStock(page: Page) {
  await page.getByLabel('As of (IST)').fill('2026-10-22T10:00')
  await page.getByLabel('Covered fabric qualities').fill('SJ180')
  await page.getByLabel('Quantity unit').selectOption('kg')
  for (const [label, header] of [
    ['Lot ID', 'lot_id'],
    ['Fabric quality', 'fabric_quality'],
    ['Colour', 'colour'],
    ['Quantity', 'qty'],
  ])
    await page.getByLabel(`${label} column`, { exact: true }).selectOption(header)
}

const stockFile = { name: 'stock.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) }

async function overflow(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
}

test('the order list marks saved advice that newer evidence has overtaken', async ({ page }) => {
  const [first, second, third] = orders.items
  await mock(page, (path) =>
    path === '/decisions/orders'
      ? {
          json: {
            items: [
              { ...first, latest: { ...first.latest, outdated: true } },
              { ...second, total_qty: null },
              { ...third, latest: null },
            ],
          },
        }
      : undefined,
  )
  await page.goto('/')
  await expect(page.getByRole('columnheader', { name: 'Last saved advice' })).toBeVisible()
  const replay = page.getByRole('link', { name: /changed since\. Replay/ })
  await expect(replay).toHaveCount(1)
  await expect(page.getByText('Not evaluated yet')).toBeVisible()
  await expect(page.getByText('Not recorded', { exact: true })).toBeVisible()
  await replay.click()
  // The latest evidence, not the saved cutoff.
  await expect(page).toHaveURL(new RegExp(`/orders/${first.order_id}$`))
})

test('a corrected file at the same path can be chosen again', async ({ page }, info) => {
  const file = info.outputPath('stock.csv')
  writeFileSync(file, 'lot_id,wrong\nL-221,1\n')
  await mock(page, () => undefined)
  await page.goto('/imports')
  const input = page.getByLabel('CSV file')
  const columns = page.getByLabel('Lot ID column', { exact: true }).locator('option')
  for (const header of ['wrong', 'corrected']) {
    writeFileSync(file, readFileSync(file, 'utf8').replace('wrong', header))
    const chooser = page.waitForEvent('filechooser')
    await input.click()
    await (await chooser).setFiles(file)
    await expect(columns).toHaveText(['Not mapped', 'lot_id', header])
  }
  await expect(page.getByText('Using stock.csv')).toBeVisible()
  // Opening the picker empties the control; that is what lets the same path count as a change.
  const cancelled = page.waitForEvent('filechooser')
  await input.click()
  await cancelled
  await expect(input).toHaveValue('')
  await expect(page.getByText('Using stock.csv')).toBeVisible()
})

test('publishing says when replays use the facts and which results were already recorded', async ({
  page,
}) => {
  await mock(page, (path) => {
    if (path.endsWith('/imports/preview')) return { json: imports.ready_preview }
    if (path.endsWith('/imports/publish')) return { json: { ...imports.published, repeated_qc: 2 } }
  })
  await page.goto('/imports')
  await signIn(page)
  await page.getByLabel('Workspace').selectOption('ws-a')
  await page.getByLabel('CSV file').setInputFiles(stockFile)
  await fillStock(page)
  await page.getByRole('button', { name: 'Preview import' }).click()
  await page.getByRole('button', { name: 'Publish import' }).click()
  await expect(page.getByText(/replays include them from 10:03:00 IST/)).toBeVisible()
  await expect(page.getByText(/2 quality results were already recorded/)).toBeVisible()
})

test('an import error does not follow the person into another workspace', async ({ page }) => {
  await mock(page, (path) =>
    path.endsWith('/imports/preview')
      ? { status: 503, json: { code: 'UNAVAILABLE', message: 'Preview is down in ws-a' } }
      : undefined,
  )
  await page.goto('/imports')
  await signIn(page)
  await page.getByLabel('Workspace').selectOption('ws-a')
  await page.getByLabel('CSV file').setInputFiles(stockFile)
  await fillStock(page)
  await page.getByRole('button', { name: 'Preview import' }).click()
  await expect(page.getByText('Preview is down in ws-a')).toBeVisible()
  await page.getByLabel('Workspace').selectOption('ws-b')
  await expect(page.getByText('Preview is down in ws-a')).toHaveCount(0)
})

test('the lab shows a failed lookup, then an empty one, and explains a closed Adopt button', async ({
  page,
}) => {
  let stored: Answer = { status: 500, json: { code: 'DOWN', message: 'Down' } }
  let adopted = false
  await mock(page, (path, _url, method) => {
    if (path.endsWith('/policies')) return { json: lab.policies }
    if (path.endsWith('/policies/diff')) return { json: lab.diff }
    if (path.endsWith('/adopt')) {
      adopted = true
      return { status: 401, json: { code: 'SIGN_IN_REQUIRED', message: 'Sign in' } }
    }
    if (path.endsWith('/regression-runs') && method === 'GET') return stored
  })
  await page.goto('/lab')
  await expect(page.getByText('The stored run could not be loaded.')).toBeVisible()
  stored = { json: { items: [] } }
  await page.getByRole('button', { name: 'Retry stored run' }).click()
  await expect(page.getByText('No stored run compares this candidate yet.')).toBeVisible()

  stored = { json: { items: [{ ...lab.run, baseline_policy_digest: 'an-older-policy' }] } }
  await page.reload()
  await page.getByLabel(/Acknowledgement for/).fill('Reviewed')
  await expect(page.getByRole('button', { name: 'Adopt policy' })).toBeDisabled()
  await expect(page.getByText(/compared against an earlier policy or engine/)).toBeVisible()

  stored = { json: { items: [lab.run] } }
  await page.reload()
  await page.getByLabel(/Acknowledgement for/).fill('Reviewed')
  await page.getByRole('button', { name: 'Adopt policy' }).click()
  await expect(page.getByText(/needs a signed-in owner of a private workspace/)).toBeVisible()
  expect(adopted).toBe(true)
})

test('a refused adoption says what the server said, not to edit the acknowledgements', async ({
  page,
}) => {
  const message = 'the suite changed after this run; run it again'
  await mock(page, (path, _url, method) => {
    if (path.endsWith('/policies')) return { json: lab.policies }
    if (path.endsWith('/policies/diff')) return { json: lab.diff }
    if (path.endsWith('/adopt')) return { status: 409, json: { code: 'SUITE_CHANGED', message } }
    if (path.endsWith('/regression-runs') && method === 'GET') return { json: { items: [lab.run] } }
  })
  await page.goto('/lab')
  await page.getByLabel(/Acknowledgement for/).fill('Reviewed')
  await page.getByRole('button', { name: 'Adopt policy' }).click()
  await expect(page.getByText(message)).toBeVisible()
})

test('failed policy, policy-change and review reads can be retried from the keyboard', async ({
  page,
}) => {
  let down = true
  await mock(page, (path) => {
    if (path.startsWith('/decisions/') && down)
      return { status: 400, json: { code: 'DOWN', message: 'Down' } }
    if (path.endsWith('/policies')) return { json: lab.policies }
    if (path.endsWith('/policies/diff')) return { json: lab.diff }
    if (path.endsWith('/regression-runs')) return { json: { items: [] } }
    if (path.endsWith('/review-items')) return { json: { items: [] } }
  })
  const retry = async (name: string, answer: string) => {
    down = true
    const button = page.getByRole('button', { name })
    await expect(button).toBeVisible({ timeout: 20_000 })
    down = false
    await button.press('Enter')
    await expect(page.getByText(answer)).toBeVisible()
    // The button is gone, and focus stayed on the page instead of falling back to its start.
    await expect(button).toHaveCount(0)
    expect(await page.evaluate(() => document.activeElement?.tagName)).toMatch(/SECTION|MAIN/)
  }
  await page.goto('/lab')
  await retry('Retry policies', 'No stored run compares this candidate yet.')
  await page.goto('/review')
  await retry('Retry review items', 'No items need review')
})

test('a failed policy comparison can be retried', async ({ page }) => {
  let down = true
  await mock(page, (path) => {
    if (path.endsWith('/policies')) return { json: lab.policies }
    if (path.endsWith('/policies/diff'))
      return down ? { status: 400, json: { code: 'DOWN', message: 'Down' } } : { json: lab.diff }
    if (path.endsWith('/regression-runs')) return { json: { items: [] } }
  })
  await page.goto('/lab')
  const button = page.getByRole('button', { name: 'Retry policy changes' })
  await expect(button).toBeVisible({ timeout: 20_000 })
  down = false
  await button.click()
  await expect(page.getByText(lab.diff.changes[0].path)).toBeVisible()
})

test('a signed-in person on the public demo is told to choose a private workspace', async ({
  page,
}) => {
  await mock(page, () => undefined)
  await page.goto('/imports')
  await expect(page.getByText(/Sign in before you fill in this form/)).toBeVisible()
  await signIn(page)
  await expect(page.getByText(/Choose a private workspace before/)).toBeVisible()
  await page.getByLabel('Workspace').selectOption('ws-a')
  await expect(page.getByText(/Choose a private workspace before/)).toHaveCount(0)
})

test('closing fact details returns focus to the button that opened them', async ({ page }) => {
  await mock(page, (path) => {
    if (path.endsWith('/timeline')) return { json: timeline }
    if (path.endsWith('/orders/POLO-221')) return { json: decision }
  })
  await page.goto('/orders/POLO-221')
  const fact = page.getByRole('button', { name: 'fact-lot-221', exact: true }).first()
  await fact.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(fact).toBeFocused()

  await page.goto('/orders/POLO-221/timeline')
  const event = page.getByRole('button', { name: /^Open fact/ }).last()
  await event.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(event).toBeFocused()
})

test('a failed timeline replay says why and can be retried', async ({ page }) => {
  let limited = true
  const times = ['2026-10-22T04:06:05Z', '2026-10-22T04:06:50Z']
  await mock(page, (path) => {
    if (path.endsWith('/timeline'))
      return {
        json: {
          knowledge_times: times,
          events: times.map((known_at, index) => ({
            ...timeline.events[0],
            known_at,
            fact_id: `fact-${index}`,
          })),
        },
      }
    if (path.endsWith('/orders/POLO-221'))
      return limited
        ? { status: 429, json: { code: 'RATE_LIMITED', message: 'Try again in 30 seconds.' } }
        : { json: decision }
  })
  await page.goto('/orders/POLO-221/timeline')
  await expect(page.getByText(/Try again in 30 seconds\./)).toBeVisible()
  limited = false
  await page.getByRole('button', { name: 'Retry replay' }).click()
  await expect(page.getByText('Decision digest:')).toBeVisible()
  // Two events in the same minute read differently.
  const slider = page.getByRole('slider', { name: 'Knowledge-time cutoff' })
  await expect(slider).toHaveAttribute('aria-valuetext', /22 Oct, 2026, 09:36:50 IST/)
  await slider.press('Home')
  await expect(slider).toHaveAttribute('aria-valuetext', /22 Oct, 2026, 09:36:05 IST/)
})

test('only the source a finding names carries its state', async ({ page }) => {
  const source = decision.facts.find((fact) => fact.id === 'fact-allocation-221')!
  await mock(page, (path) =>
    path.endsWith('/orders/POLO-221')
      ? {
          json: {
            ...decision,
            gate: {
              ...decision.gate,
              state: 'STALE',
              findings: [
                {
                  code: 'stale_evidence',
                  state: 'STALE',
                  entity_key: source.entity_key,
                  fact_ids: [source.id],
                  detail: 'Too old',
                  rule_id: null,
                },
              ],
            },
          },
        }
      : undefined,
  )
  await page.goto('/orders/POLO-221')
  const rows = page.getByText('Latest fact from each source').locator('..')
  await expect(rows.getByText(/· observed/).first()).toBeVisible()
  expect(await rows.getByText(/· observed/).count()).toBeGreaterThan(1)
  await expect(rows.getByText('STALE', { exact: true })).toHaveCount(1)
})

test('a failed workspace list is reported and focus moves to the page after sign-in', async ({
  page,
}) => {
  let down = true
  await mock(page, (path) => {
    if (path === '/workspaces' && down) return { status: 400, json: { code: 'DOWN', message: 'x' } }
    if (path === '/decisions/orders') return { json: orders }
  })
  await page.goto('/')
  await signIn(page)
  await expect(page.locator('#main-content')).toBeFocused()
  await expect(page.getByText('Your workspaces could not be loaded.')).toBeVisible({
    timeout: 20_000,
  })
  down = false
  await page.getByRole('button', { name: 'Retry workspaces' }).click()
  await expect(page.getByLabel('Workspace').locator('option')).toHaveCount(3)
})

test('real-length identifiers do not widen the page on a phone', async ({ page }) => {
  const digest = `sha256:${'a1b2c3d4'.repeat(8)}`
  const id = '3f0c1a52-7c1e-4b0e-9d0b-0a7f3f6f1c11'
  await mock(page, (path) => {
    if (path.endsWith('/imports/preview'))
      return { json: { ...imports.ready_preview, preview_digest: digest } }
    if (path.endsWith('/review-items/sync')) return { json: { created: 0 } }
    if (path.endsWith('/review-items'))
      return {
        json: {
          items: review.items.map((item) => ({ ...item, id: `${id}:${item.id}`, assignee: null })),
        },
      }
    if (path.endsWith('/policies'))
      return {
        json: JSON.parse(JSON.stringify(lab.policies).replaceAll('policy-candidate', digest)),
      }
    if (path.endsWith('/policies/diff')) return { json: lab.diff }
    if (path.endsWith('/regression-runs'))
      return {
        json: { items: [{ ...lab.run, suite_digest: digest, candidate_policy_digest: digest }] },
      }
  })
  await page.setViewportSize({ width: 320, height: 720 })
  await page.goto('/imports')
  await signIn(page)
  await page.getByLabel('Workspace').selectOption('ws-a')
  await page.getByLabel('CSV file').setInputFiles(stockFile)
  await fillStock(page)
  await page.getByRole('button', { name: 'Preview import' }).click()
  await expect(page.getByText(digest)).toBeVisible()
  expect(await overflow(page)).toBeLessThanOrEqual(0)
  for (const [path, ready] of [
    ['/review', page.getByRole('button', { name: /^Assign/ }).first()],
    ['/lab', page.getByText('Latest stored regression run loaded.')],
  ] as const) {
    await page.evaluate((to) => {
      window.history.pushState({}, '', to)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, path)
    await expect(ready).toBeVisible()
    expect(await overflow(page), path).toBeLessThanOrEqual(0)
  }
})

test('imported fact identifiers do not widen the order pages on a phone', async ({ page }) => {
  // The shape `publish.py` stores: profile, file digest, row, observation digest.
  const long = (text: string) =>
    JSON.parse(
      text.replaceAll(/"fact-([a-z]+)-(\d+)"/g, `"$1:a1b2c3d4e5f6:$2:${'a1b2c3d4'.repeat(8)}"`),
    ) as unknown
  await mock(page, (path) => {
    if (path === '/decisions/orders') return { json: orders }
    if (path.endsWith('/timeline')) return { json: long(JSON.stringify(timeline)) }
    if (path.endsWith('/orders/POLO-221')) return { json: long(JSON.stringify(decision)) }
  })
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 720 })
    await page.goto('/')
    await expect(page.getByRole('link', { name: 'POLO-221', exact: true })).toBeVisible()
    expect(await overflow(page), `orders at ${width}`).toBeLessThanOrEqual(0)
    await page.goto('/orders/POLO-221')
    await expect(page.getByRole('button', { name: /^lot:a1b2/ }).first()).toBeVisible()
    expect(await overflow(page), `order at ${width}`).toBeLessThanOrEqual(0)
    await page.goto('/orders/POLO-221/timeline')
    const open = page.getByRole('button', { name: /^Open fact/ })
    await expect(open.first()).toBeVisible()
    expect(await overflow(page), `timeline at ${width}`).toBeLessThanOrEqual(0)
    // The list clips what does not fit, so check that nothing reaches past its edge.
    for (const box of await Promise.all((await open.all()).map((item) => item.boundingBox())))
      expect(box!.x + box!.width).toBeLessThanOrEqual(width)
  }
})
