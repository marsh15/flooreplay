import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

import fixture from './fixtures/decisions/review.json' with { type: 'json' }

type Posted = { path: string; body: Record<string, unknown> }

/** Serves the review queue the way the backend does: one item per flagged field. */
async function mockReviewApi(page: Page, posted: Posted[] = []) {
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    if (path.endsWith('/review-items')) {
      expect(url.searchParams.get('workspace_id')).toBeTruthy()
      return route.fulfill({ json: fixture })
    }
    if (
      /\/review-items\/[^/]+\/(confirm|reject|assign)$/.test(path) &&
      request.method() === 'POST'
    ) {
      posted.push({ path: path.split('/review-items/')[1], body: request.postDataJSON() })
      return route.fulfill({ json: fixture.items[0] })
    }
    return route.fulfill({ status: 404, json: { detail: 'Unexpected review request' } })
  })
}

test('review items group per source, quote Tamil evidence and hide resolved items', async ({
  page,
}) => {
  await mockReviewApi(page)
  await page.goto('/review')
  await expect(page.getByRole('heading', { name: 'Review queue' })).toBeVisible()
  // Four pending sources; the confirmed item is not shown.
  await expect(page.getByRole('article')).toHaveCount(4)
  await expect(page.getByRole('link', { name: 'Open order POLO-224' })).toHaveAttribute(
    'href',
    '/orders/POLO-224?evaluation=eval-224',
  )
  await expect(page.getByText('துளை இல்லை', { exact: true })).toBeVisible()
  await expect(page.getByText('(characters 12–22)')).toBeVisible()
  await expect(page.getByText('hole illa', { exact: true })).toBeVisible()
  await expect(page.getByText('no holes')).toHaveCount(0)
  await expect(page.getByText('Assigned to: reviewer-1')).toBeVisible()

  const axe = await new AxeBuilder({ page }).analyze()
  expect(axe.violations).toEqual([])
})

test('each item offers only the actions the API accepts for it', async ({ page }) => {
  const posted: Posted[] = []
  await mockReviewApi(page, posted)
  await page.goto('/review')
  // A failed claim needs a new fact to be confirmed, so it can only be rejected here.
  await expect(page.getByRole('button', { name: /^Confirm/ })).toHaveCount(1)
  const confirm = page.getByRole('button', { name: 'Confirm not stated in ext-missing' })
  await expect(confirm).toBeDisabled()
  await page.getByLabel('Reason for ext-missing').fill('  ')
  await expect(confirm).toBeDisabled()
  await page.getByLabel('Reason for ext-missing').fill('The note gives no quantity.')
  await confirm.click()
  await expect(page.getByText('Review action recorded.')).toBeVisible()

  await page.getByLabel('Reason for ext-tamil').fill('The note says there is no hole.')
  await page.getByRole('button', { name: 'Reject ext-tamil' }).click()
  await expect.poll(() => posted.length).toBe(3)

  // An order closes only when a final decision is recorded on it.
  const order = page.getByRole('article').filter({ hasText: 'POLO-224' })
  await expect(order.getByRole('link', { name: 'Open order POLO-224' })).toBeVisible()
  await expect(order.getByRole('textbox')).toHaveCount(0)
  await expect(order.getByRole('button', { name: /reject|close|confirm/i })).toHaveCount(0)
  await expect
    .poll(() => posted)
    .toEqual([
      { path: 'item-missing/confirm', body: { note: 'The note gives no quantity.' } },
      { path: 'item-lot/reject', body: { note: 'The note says there is no hole.' } },
      { path: 'item-issue/reject', body: { note: 'The note says there is no hole.' } },
    ])
})

test('a refusal is explained and the queue reloads after a partly saved action', async ({
  page,
}) => {
  let tamilRejected = false
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/review-items'))
      return route.fulfill({
        json: {
          items: fixture.items.filter((item) => !(tamilRejected && item.id === 'item-lot')),
        },
      })
    if (path.endsWith('/item-lot/reject')) {
      tamilRejected = true
      return route.fulfill({ json: fixture.items[0] })
    }
    if (path.endsWith('/item-issue/reject'))
      return route.fulfill({
        status: 403,
        json: {
          code: 'REVIEW_ASSIGNEE_REQUIRED',
          message: 'Only the assignee or a workspace owner can decide this item',
        },
      })
    return route.fulfill({ status: 404, json: { detail: 'Unexpected review request' } })
  })
  await page.goto('/review')
  await page.getByLabel('Reason for ext-tamil').fill('Checked with QC.')
  await page.getByRole('button', { name: 'Reject ext-tamil' }).click()
  await expect(page.getByRole('alert')).toContainText('Only the assignee or a workspace owner')
  await expect(page.getByText('(characters 0–5)')).toHaveCount(0)
  await expect(page.getByText('துளை இல்லை', { exact: true })).toBeVisible()
})

test('signed-out visitors are told to sign in instead of seeing an empty queue', async ({
  page,
}) => {
  await page.route('**/api/v1/**', (route) =>
    route.fulfill({ status: 401, json: { code: 'SIGN_IN_REQUIRED', message: 'Sign in' } }),
  )
  await page.goto('/review')
  await expect(page.getByText(/Sign in to see the review queue/)).toBeVisible()
})

test('private review rows disappear on sign out even when the queue remains mounted', async ({
  page,
}) => {
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
    const owner = route.request().headers().authorization === 'Bearer synthetic-owner'
    if (path.endsWith('/auth/login'))
      return route.fulfill({
        json: {
          token: 'synthetic-owner',
          user: { id: 'owner', username: 'owner', display_name: 'Owner', role: 'owner' },
        },
      })
    if (path.endsWith('/auth/logout')) return route.fulfill({ json: { logged_out: true } })
    if (path.endsWith('/workspaces')) return route.fulfill({ json: { items: [] } })
    if (path.endsWith('/review-items'))
      return route.fulfill({ json: owner ? fixture : { items: [] } })
    return route.fulfill({ status: 404, json: { detail: 'Unexpected private queue request' } })
  })

  await page.goto('/review')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByLabel('Username').fill('owner')
  await page.getByLabel('Password').fill('synthetic-password')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByText('துளை இல்லை', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByText('துளை இல்லை', { exact: true })).toHaveCount(0)
  await expect(page.getByText('No items need review')).toBeVisible()
})
