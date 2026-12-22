import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

import { ensureBackend, signInOwner } from './helpers'

/**
 * The one live order-decisions spec: no mocks, the real API and the seeded synthetic demo.
 * Needs `make seed` (the public demo). The private half needs an owner who has run
 * `python -m flooreplay decisions-demo --owner <E2E_USERNAME>` and it adopts a policy, which
 * can happen once per workspace, so it runs only when E2E_PRIVATE_SANDBOX=1 (CI sets it on a
 * fresh database). Locally, load the sandbox for a new owner before each such run. One sign-in
 * only: the login limit is 10 per 15 minutes.
 */
test.beforeAll(ensureBackend)

test('an anonymous visitor walks the public demo', async ({ page }) => {
  // --- the public demo, signed out -----------------------------------------------------------
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Order decisions' })).toBeVisible()
  await expect(page.getByText('Showing the public synthetic demo.')).toBeVisible()
  for (const order of ['POLO-221', 'POLO-222', 'POLO-223', 'POLO-224', 'POLO-225'])
    await expect(page.getByRole('link', { name: order, exact: true })).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

  await page.getByRole('link', { name: 'POLO-221', exact: true }).click()
  await expect(page.getByRole('heading', { name: /POLO-221/ })).toBeVisible()
  await expect(page.getByText('READY', { exact: true }).first()).toBeVisible()
  await expect(page.locator('#recommendation').getByText('ACCEPT', { exact: true })).toBeVisible()
  await expect(page.getByText(/This replay is unsettled/)).toHaveCount(0)
  await expect(page.getByText(/signed-in account and a private workspace/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Record final decision' })).toHaveCount(0)
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

  // Scrub back in time: before the dyeing note it is READY, with the note it is CONFLICTING.
  await page.getByRole('link', { name: 'Knowledge timeline' }).click()
  const scrubber = page.getByRole('slider', { name: 'Knowledge-time cutoff' })
  // Wait for the native slider to reflect each navigation before sending the next key.
  // The URL can change before React renders the new value. The knowledge times are 09:00,
  // 10:30, and 12:30 IST.
  await expect(scrubber).toHaveValue('2')
  await scrubber.press('Home')
  await expect(page).toHaveURL(/cutoff=2026-10-22T03%3A30%3A00Z/)
  await expect(scrubber).toHaveValue('0')
  await expect(page.getByText('Gate: READY')).toBeVisible()
  await scrubber.press('ArrowRight')
  await expect(page).toHaveURL(/cutoff=2026-10-22T05%3A00%3A00Z/)
  await expect(scrubber).toHaveValue('1')
  await expect(page.getByText('Gate: CONFLICTING')).toBeVisible()
  await scrubber.press('End')
  await expect(page).toHaveURL(/cutoff=2026-10-22T07%3A00%3A00Z/)
  await expect(scrubber).toHaveValue('2')
  await expect(page.getByText('Gate: READY')).toBeVisible()
  await expect(page.getByText(/dyeing|fabric qc/i).first()).toBeVisible()
  await scrubber.press('Home')
  await expect(page).toHaveURL(/cutoff=2026-10-22T03%3A30%3A00Z/)
  await page.getByRole('button', { name: 'Open fact note-L-221-shade', exact: true }).click()
  await expect(page).toHaveURL(/cutoff=2026-10-22T05%3A00%3A00Z/)
  await expect(
    page.getByRole('dialog').getByText('note-L-221-shade', { exact: true }).first(),
  ).toBeVisible()
  await page.getByRole('button', { name: 'Close fact details' }).click()

  // The lab shows the stored regression run: one FIXED and one REGRESSION.
  await page.getByRole('link', { name: 'Replay lab' }).click()
  await expect(page.getByText('Latest stored regression run loaded.')).toBeVisible()
  await expect(page.getByText('FIXED', { exact: true })).toBeVisible()
  await expect(page.getByText('REGRESSION', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Adopt policy' })).toBeDisabled()
})

test('a signed-in owner records a decision and adopts a policy in a private workspace', async ({
  page,
}) => {
  test.skip(
    !process.env.E2E_PRIVATE_SANDBOX,
    'Set E2E_PRIVATE_SANDBOX=1 with a freshly loaded sandbox',
  )
  await page.goto('/')
  await signInOwner(page)
  // The first option is the public demo; the owner's personal workspace follows it.
  await page.getByLabel('Workspace').selectOption({ index: 1 })
  await page.getByRole('link', { name: 'Order decisions' }).first().click()
  await page.getByRole('link', { name: 'POLO-221', exact: true }).click()
  await page.getByLabel('Reason for this decision').fill('QA resolved the stock conflict.')
  await page.getByRole('button', { name: 'Record final decision' }).click()
  await expect(page.getByRole('heading', { name: 'Recorded decisions' })).toBeVisible()
  await expect(page.getByText('QA resolved the stock conflict.', { exact: true })).toBeVisible()

  await page.getByRole('link', { name: 'Replay lab' }).click()
  await expect(page.getByText('Latest stored regression run loaded.')).toBeVisible()
  await page
    .getByLabel(/Acknowledgement for Capacity is short but overtime covers it/)
    .fill('A one hour overtime cap is acceptable for this factory.')
  await page.getByRole('button', { name: 'Adopt policy' }).click()
  await expect(page.getByText('Policy adopted')).toBeVisible()

  await page.getByRole('link', { name: 'Order decisions' }).first().click()
  await page.getByRole('link', { name: 'POLO-221', exact: true }).click()
  await expect(page.getByText('QA resolved the stock conflict.', { exact: true })).toBeVisible()
  await expect(page).toHaveURL(/policy=sha256%3A/)

  await page.getByRole('link', { name: 'Replay with adopted policy' }).click()
  await expect(page.getByRole('heading', { name: /Order POLO-221/ })).toBeVisible()
  await expect(page).not.toHaveURL(/policy=/)
  await expect(page.getByText('QA resolved the stock conflict.', { exact: true })).toHaveCount(0)

  // Without a cutoff this is the latest replay, where a lot and QC conflict can be settled.
  await page.getByRole('link', { name: 'Order decisions' }).first().click()
  await page.getByRole('link', { name: 'POLO-221', exact: true }).click()
  await page.getByRole('link', { name: 'Replay latest evidence' }).click()
  const resolve = page.getByRole('form', { name: 'Resolve lot L-221' })
  await resolve.getByLabel(/Usable quantity of L-221/).fill('999999')
  await resolve.getByLabel('Reason for L-221').fill('Rolls 4 to 9 were inspected again.')
  await resolve.getByRole('button', { name: 'Save usable quantity' }).click()
  await expect(resolve.getByText(/Usable quantity cannot exceed/)).toBeVisible()
  await resolve.getByLabel(/Usable quantity of L-221/).fill('2700.5')
  await resolve.getByRole('button', { name: 'Save usable quantity' }).click()
  await expect(resolve.getByText(/Saved. Replays include it from/)).toBeVisible()

  // An order recorded as needing review waits in the queue until a final decision is recorded.
  await page.getByRole('link', { name: 'Order decisions' }).first().click()
  await page.getByRole('link', { name: 'POLO-222', exact: true }).click()
  await page.getByRole('link', { name: 'Replay latest evidence' }).click()
  await expect(page).not.toHaveURL(/evaluation=/)
  await page.getByLabel('Final decision').selectOption('NEEDS_REVIEW')
  await page.getByLabel('Reason for this decision').fill('The stock evidence is out of date.')
  await page.getByRole('button', { name: 'Record final decision' }).click()
  await expect(page.getByText('Final decision recorded with its reason.')).toBeVisible()
  await page.getByRole('link', { name: 'Review queue' }).first().click()
  const waiting = page.getByRole('link', { name: 'Open order POLO-222' })
  await expect(waiting.last()).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  await waiting.last().click()
  await page.getByLabel('Final decision').selectOption('DECLINE')
  await page.getByLabel('Reason for this decision').fill('The buyer cannot wait for a recount.')
  await page.getByRole('button', { name: 'Record final decision' }).click()
  await expect(page.getByText('Final decision recorded with its reason.')).toBeVisible()
  await page.getByRole('link', { name: 'Review queue' }).first().click()
  await expect(page.getByText('Loading review items…')).toHaveCount(0)
  await expect(waiting).toHaveCount(0)
})
