import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', (route) =>
    route.fulfill({ status: 404, json: { detail: 'Not Found' } }),
  )
  await page.goto('/')
  await page.getByRole('link', { name: 'Replay lab' }).click()
  await expect(page).toHaveTitle('Replay lab · FloorReplay')
})

test('a page change moves focus to the new page', async ({ page }) => {
  await expect(page.locator('#main-content')).toBeFocused()
})

test('a page change that finishes after sign-in opens leaves the form alone', async ({ page }) => {
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByLabel('Username').fill('member')
  await page.goBack()
  await expect(page).toHaveTitle('Order decisions · FloorReplay')
  await expect(page.getByLabel('Username')).toBeFocused()
  await expect(page.getByLabel('Username')).toHaveValue('member')
  await page.getByLabel('Password').fill('synthetic-password')
})
