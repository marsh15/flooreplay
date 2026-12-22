import AxeBuilder from '@axe-core/playwright'
import { mkdirSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import orders from './fixtures/decisions/orders.json' with { type: 'json' }
import readyDecision from './fixtures/decisions/ready-decision.json' with { type: 'json' }
import conflictingDecision from './fixtures/decisions/conflicting-decision.json' with { type: 'json' }
import overtimeDecision from './fixtures/decisions/overtime-decision.json' with { type: 'json' }
import reviewDecision from './fixtures/decisions/review-decision.json' with { type: 'json' }

async function mockDecisionApi(page: Page) {
  let records: unknown[] = []
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1/decisions', '')
    if (path === '/orders') return route.fulfill({ json: orders })
    if (path === '/orders/POLO-221') return route.fulfill({ json: { ...readyDecision, records } })
    if (path === '/orders/POLO-222') return route.fulfill({ json: conflictingDecision })
    if (path === '/orders/POLO-223') return route.fulfill({ json: overtimeDecision })
    if (path === '/orders/POLO-224') return route.fulfill({ json: reviewDecision })
    if (path === '/orders/POLO-221/records') {
      const body = route.request().postDataJSON()
      records = [
        {
          id: 'record-1',
          recorded_at: '2026-10-22T06:00:00Z',
          reviewer: 'Maya',
          engine_outcome: 'ACCEPT',
          final_outcome: body.final_outcome,
          reason: body.reason,
          override: body.final_outcome !== 'ACCEPT',
        },
      ]
      return route.fulfill({ json: records[0] })
    }
    return route.fulfill({ status: 503, json: { message: 'Unavailable in workbench test' } })
  })
}

test('home lists order outcomes and the decision workbench exposes evidence', async ({ page }) => {
  await mockDecisionApi(page)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Order decisions' })).toBeVisible()
  await expect(page.getByRole('link', { name: /POLO-221/ })).toBeVisible()
  await expect(page.getByText('Accept', { exact: true }).first()).toBeVisible()
  const homeAxe = await new AxeBuilder({ page }).analyze()
  expect(homeAxe.violations).toEqual([])
  await page.setViewportSize({ width: 1440, height: 900 })
  mkdirSync('test-results/core', { recursive: true })
  await page.screenshot({ path: 'test-results/core/order-decisions-home-1440.png', fullPage: true })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'test-results/core/order-decisions-home-390.png', fullPage: true })

  await page.getByRole('link', { name: /POLO-221/ }).click()
  await expect(page.getByRole('heading', { name: /POLO-221/ })).toBeVisible()
  await expect(page.getByText('READY', { exact: true })).toBeVisible()
  await expect(page.getByText('4,305 m', { exact: true })).toBeVisible()
  for (const width of [320, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.screenshot({
    path: 'test-results/core/order-decision-workbench-1440.png',
    fullPage: true,
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({
    path: 'test-results/core/order-decision-workbench-390.png',
    fullPage: true,
  })
  await expect(
    page.getByRole('button', { name: 'fact-lot-221', exact: true }).first(),
  ).toBeVisible()
  await page.getByRole('button', { name: 'fact-lot-221', exact: true }).first().click()
  await expect(page.getByRole('heading', { name: 'Fact details' })).toBeVisible()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByText('fact-lot-220', { exact: true }).first()).toBeVisible()
  const workbenchAxe = await new AxeBuilder({ page }).analyze()
  expect(workbenchAxe.violations).toEqual([])
})

test('the workbench displays the replayed ship date when evidence includes an older order', async ({
  page,
}) => {
  const current = readyDecision.facts.find((fact) => fact.kind === 'order_request')!
  const older = {
    ...current,
    id: 'previous-order-request',
    payload: { ...current.payload, ship_date: '2026-11-20' },
  }
  await page.route('**/api/v1/decisions/orders/POLO-221?*', (route) =>
    route.fulfill({
      json: {
        ...readyDecision,
        ship_date: '2026-11-12',
        facts: [older, ...readyDecision.facts],
      },
    }),
  )
  await page.goto('/orders/POLO-221')
  const shipDate = page.locator('dl > div').filter({ hasText: 'Ship date' })
  await expect(shipDate.getByText('2026-11-12', { exact: true })).toBeVisible()
})

test('recording retries the same override and pins the replay that was shown', async ({ page }) => {
  const attempts: Record<string, unknown>[] = []
  let records: unknown[] = []
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname.replace('/api/v1/decisions', '')
    if (path === '/api/v1/auth/login')
      return route.fulfill({
        json: {
          token: 'mock-token',
          user: { id: 'maya', username: 'maya', display_name: 'Maya', role: 'owner' },
        },
      })
    if (path === '/api/v1/workspaces')
      return route.fulfill({
        json: {
          items: [
            { id: 'private-mock', name: 'Private workspace', role: 'owner', visibility: 'private' },
          ],
        },
      })
    if (path === '/orders')
      return route.fulfill({
        json: { items: orders.items.map((item) => ({ ...item, latest: null })) },
      })
    if (path === '/orders/POLO-221') {
      const cutoff = url.searchParams.get('cutoff')
      const replay =
        cutoff === readyDecision.cutoff || attempts.length === 0
          ? readyDecision
          : { ...readyDecision, cutoff: '2026-10-22T05:30:01Z' }
      return route.fulfill({
        json: { ...replay, records: cutoff === readyDecision.cutoff ? records : [] },
      })
    }
    if (path === '/orders/POLO-221/records') {
      attempts.push(route.request().postDataJSON())
      if (attempts.length === 1) {
        return route.fulfill({ status: 503, json: { message: 'Recording response lost' } })
      }
      records = [
        {
          id: 'record-1',
          recorded_at: '2026-10-22T06:00:00Z',
          reviewer: 'Maya',
          engine_outcome: 'ACCEPT',
          final_outcome: 'DECLINE',
          reason: 'Fabric delayed',
          override: true,
        },
      ]
      return route.fulfill({ json: records[0] })
    }
    return route.fulfill({ status: 503, json: { message: 'Unavailable in record test' } })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByLabel('Username').fill('maya')
  await page.getByLabel('Password').fill('mock-password')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByLabel('Workspace').selectOption('private-mock')
  await page.getByRole('link', { name: 'POLO-221', exact: true }).click()
  await expect(page).toHaveURL(/\/orders\/POLO-221$/)
  await page.getByLabel('Final decision').selectOption('DECLINE')
  await expect(page.getByText('Human override', { exact: true })).toBeVisible()
  await page.getByLabel('Reason for this decision').fill('  Fabric delayed  ')
  const submit = page.getByRole('button', { name: 'Record final decision' })
  await submit.click()
  await expect(page.getByText('Recording response lost')).toBeVisible()
  await submit.click()
  await expect
    .poll(() => attempts)
    .toEqual([
      {
        cutoff: '2026-10-22T05:30:00Z',
        policy_digest: 'policy-v1-abc',
        decision_digest: 'decision-ready-221',
        final_outcome: 'DECLINE',
        reason: 'Fabric delayed',
        idempotency_key: expect.stringMatching(/^[a-f0-9-]{36}$/),
      },
      attempts[0],
    ])
  await expect(page).toHaveURL(/cutoff=2026-10-22T05%3A30%3A00Z&policy=policy-v1-abc/)
  await expect(page.getByRole('heading', { name: 'Recorded decisions' })).toBeVisible()
  await expect(page.getByText('Fabric delayed', { exact: true })).toBeVisible()
})

test('conflicting evidence stays a written review finding and overtime conditions are explicit', async ({
  page,
}) => {
  await mockDecisionApi(page)
  await page.goto('/orders/POLO-222')
  await expect(page.getByText('CONFLICTING', { exact: true }).first()).toBeVisible()
  await expect(page.getByText(/ERP reports 4,000 m.*QC reports 1,200 m failed/)).toBeVisible()
  await expect(
    page.locator('#recommendation').getByText('NEEDS REVIEW', { exact: true }),
  ).toBeVisible()
  await page
    .getByRole('list', { name: 'Gate findings' })
    .getByRole('button', { name: 'fact-lot-222', exact: true })
    .click()
  const conflictDrawer = page.getByRole('dialog')
  await expect(
    conflictDrawer.getByText('fact-lot-222-correction', { exact: true }).first(),
  ).toBeVisible()
  await expect(
    conflictDrawer.getByText('fact-lot-222-recount', { exact: true }).first(),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Close fact details' }).click()

  await page.goto('/orders/POLO-223')
  await expect(page.getByText(/2 hours per line per day/)).toBeVisible()
  await expect(page.getByText(/across 3 lines for 10 days/)).toBeVisible()
})

test('an order affected by an unreviewed note links to the review queue', async ({ page }) => {
  await mockDecisionApi(page)
  await page.goto('/orders/POLO-224')
  await expect(page.getByText('NEEDS REVIEW', { exact: true }).first()).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'fact-note-224', exact: true }).first(),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open the review queue' })).toHaveAttribute(
    'href',
    '/review',
  )
})

test('v1 incident library has a dedicated investigations route and nav label', async ({ page }) => {
  await mockDecisionApi(page)
  await page.route('**/api/v1/incidents', (route) => route.fulfill({ json: { items: [] } }))
  await page.goto('/investigations')
  await expect(page.getByRole('heading', { name: 'Incident library' })).toBeVisible()
  await expect(
    page
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('link', { name: 'Shortfall investigations (v1)' }),
  ).toHaveAttribute('href', '/investigations')
})

test('home explains when the workspace cannot be found', async ({ page }) => {
  await page.route('**/api/v1/decisions/orders?*', (route) =>
    route.fulfill({ status: 404, json: { detail: 'Not Found' } }),
  )
  await page.goto('/')
  await expect(page.getByText(/This workspace could not be found on the server/)).toBeVisible()
  await expect(
    page.locator('#main-content').getByRole('link', { name: 'Shortfall investigations (v1)' }),
  ).toHaveAttribute('href', '/investigations')
  await expect(page.getByText('No orders yet')).toHaveCount(0)
})

test('a member settles a lot and QC conflict on the latest replay only', async ({ page }) => {
  const posted: { workspace: string | null; body: unknown }[] = []
  const conflict = {
    ...readyDecision,
    gate: {
      state: 'CONFLICTING',
      coverage_used: null,
      findings: [
        {
          code: 'conflict_rule',
          state: 'CONFLICTING',
          entity_key: 'lot:L-9',
          fact_ids: ['lot-9', 'qc-9'],
          detail: 'rule qc_claims_against_lot: lot-9 and qc-9 conflict',
          rule_id: 'qc_claims_against_lot',
        },
      ],
    },
    facts: [
      { id: 'lot-9', kind: 'fabric_lot', payload: { qty: { value: '4000', unit: 'm' } } },
      {
        id: 'qc-9',
        kind: 'fabric_qc',
        payload: { qty: { value: '1200', unit: 'm' }, issue: 'shade_fail' },
      },
    ].map((fact) => ({
      ...fact,
      entity_key: 'lot:L-9',
      valid_from: '2026-10-22T03:00:00Z',
      valid_to: null,
      known_at: '2026-10-22T03:00:00Z',
      supersedes_id: null,
      source: 'supplier_updates',
      artifact_id: null,
    })),
  }
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url())
    const path = url.pathname
    if (path.endsWith('/auth/login'))
      return route.fulfill({
        json: {
          token: 'synthetic-member',
          user: { id: 'member', username: 'member', display_name: 'Maya', role: 'reviewer' },
        },
      })
    if (path.endsWith('/workspaces'))
      return route.fulfill({
        json: {
          items: [{ id: 'ws-a', name: 'Factory A', visibility: 'private', role: 'member' }],
        },
      })
    if (path.endsWith('/decisions/orders')) return route.fulfill({ json: orders })
    if (path.endsWith('/orders/POLO-221')) return route.fulfill({ json: conflict })
    if (path.endsWith('/resolutions')) {
      posted.push({
        workspace: url.searchParams.get('workspace_id'),
        body: route.request().postDataJSON(),
      })
      return route.fulfill({
        json: {
          fact_id: 'resolution-1',
          entity_key: 'lot:L-9',
          usable_qty: { value: '2800', unit: 'm' },
          reviewer: 'Maya',
          known_at: '2026-10-22T06:00:00Z',
          usable_from: '2026-10-22T06:02:00Z',
        },
      })
    }
    return route.fulfill({ status: 404, json: { detail: 'Unexpected conflict request' } })
  })
  await page.goto('/')
  await page.getByRole('link', { name: /POLO-221/ }).click()
  await expect(page.getByRole('heading', { name: /POLO-221/ })).toBeVisible()
  const form = page.getByRole('form', { name: 'Resolve lot L-9' })
  await expect(form).toHaveCount(0) // signed out: read only

  await page.getByRole('link', { name: 'Order decisions' }).first().click()
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByLabel('Username').fill('member')
  await page.getByLabel('Password').fill('synthetic-password')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByLabel('Workspace').selectOption('ws-a')
  await page.getByRole('link', { name: /POLO-221/ }).click()
  // The link opened a pinned cutoff, so the page points to the latest replay instead.
  const replay = page.getByRole('link', { name: 'Replay the latest evidence' })
  await expect(replay).toBeVisible()
  await expect(form).toHaveCount(0)
  await replay.click()
  await expect(form.getByText(/Stock says 4000 m/)).toBeVisible()
  const save = form.getByRole('button', { name: 'Save usable quantity' })
  await expect(save).toBeDisabled()
  await form.getByLabel(/Usable quantity of L-9/).fill('2800')
  await form.getByLabel('Reason for L-9').fill('Rolls were inspected again.')
  await save.click()
  await expect(form.getByText('Saved. Replays include it from 11:32:00 IST.')).toBeVisible()
  expect(posted).toEqual([
    {
      workspace: 'ws-a',
      body: {
        rule_id: 'qc_claims_against_lot',
        left_fact_id: 'lot-9',
        right_fact_id: 'qc-9',
        usable_qty: '2800',
        reason: 'Rolls were inspected again.',
      },
    },
  ])
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
})
