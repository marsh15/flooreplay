import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

import fixture from './fixtures/decisions/lab.json' with { type: 'json' }

test('adoption stays disabled until a complete stored run and each regression acknowledgement exist', async ({
  page,
}) => {
  const adoptRequests: unknown[] = []
  const diffRequests: Record<string, unknown>[] = []
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.endsWith('/policies')) return route.fulfill({ json: fixture.policies })
    if (path.endsWith('/policies/diff')) {
      diffRequests.push(request.postDataJSON())
      return route.fulfill({ json: fixture.diff })
    }
    if (path.endsWith('/regression-runs') && request.method() === 'POST')
      return route.fulfill({ json: fixture.run })
    if (path.endsWith('/regression-runs')) return route.fulfill({ json: { items: [] } })
    if (path.endsWith('/regression-runs/run-candidate-001'))
      return route.fulfill({ json: fixture.run })
    if (path.endsWith('/regression-runs/run-candidate-001/adopt') && request.method() === 'POST') {
      adoptRequests.push(request.postDataJSON())
      return route.fulfill({ status: 200, json: { id: 'adoption-1', adopted_by: 'owner' } })
    }
    return route.fulfill({ status: 404, json: { detail: 'Unexpected lab request' } })
  })

  await page.goto('/lab')
  await expect(page.getByRole('heading', { name: 'Replay lab' })).toBeVisible()
  await page.getByLabel('Candidate policy').selectOption('policy-candidate')
  await expect(page.getByText('fabric.safety_floor_pct')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Adopt policy' })).toBeDisabled()

  await page.getByRole('button', { name: 'Run regression' }).click()
  await expect(page.getByText('Earlier fabric shortage')).toBeVisible()
  await expect(page.getByText('Safety margin order', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Adopt policy' })).toBeDisabled()

  await page
    .getByLabel('Acknowledgement for Safety margin order')
    .fill('Reviewed the safety threshold regression with the merchandiser.')
  await expect(page.getByRole('button', { name: 'Adopt policy' })).toBeEnabled()
  await page.getByRole('button', { name: 'Adopt policy' }).click()
  await expect(page.getByText('Policy adopted')).toBeVisible()
  // The run id rides in the path, only the written acknowledgements are sent, and the diff is
  // computed from the two stored policy documents rather than from bare digests.
  expect(adoptRequests).toEqual([
    {
      acknowledgements: {
        'case-regression': 'Reviewed the safety threshold regression with the merchandiser.',
      },
    },
  ])
  expect(diffRequests[0]).toEqual({
    baseline: { label: 'Current policy', engine_version: 'decision-v1' },
    candidate: { label: 'Candidate policy', engine_version: 'decision-v1' },
  })

  const axe = await new AxeBuilder({ page }).analyze()
  expect(axe.violations).toEqual([])
})

test('an incomplete regression run cannot enable adoption', async ({ page }) => {
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/policies')) return route.fulfill({ json: fixture.policies })
    if (path.endsWith('/policies/diff')) return route.fulfill({ json: fixture.diff })
    if (path.endsWith('/regression-runs') && route.request().method() === 'POST')
      return route.fulfill({ json: { ...fixture.run, complete: false } })
    if (path.endsWith('/regression-runs')) return route.fulfill({ json: { items: [] } })
    if (path.endsWith('/regression-runs/run-candidate-001'))
      return route.fulfill({ json: { ...fixture.run, complete: false } })
    return route.fulfill({ status: 404, json: { detail: 'Unexpected lab request' } })
  })

  await page.goto('/lab')
  await page.getByLabel('Candidate policy').selectOption('policy-candidate')
  await page.getByRole('button', { name: 'Run regression' }).click()
  await expect(page.getByText('Run is incomplete · suite')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Adopt policy' })).toBeDisabled()
})

test('a stored run can be refreshed after completion', async ({ page }) => {
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.endsWith('/policies')) return route.fulfill({ json: fixture.policies })
    if (path.endsWith('/policies/diff')) return route.fulfill({ json: fixture.diff })
    if (path.endsWith('/regression-runs') && request.method() === 'POST')
      return route.fulfill({ json: { ...fixture.run, complete: false } })
    if (path.endsWith('/regression-runs')) return route.fulfill({ json: { items: [] } })
    if (path.endsWith('/regression-runs/run-candidate-001'))
      return route.fulfill({ json: fixture.run })
    return route.fulfill({ status: 404, json: { detail: 'Unexpected lab request' } })
  })

  await page.goto('/lab')
  await page.getByLabel('Candidate policy').selectOption('policy-candidate')
  await page.getByRole('button', { name: 'Run regression' }).click()
  await expect(page.getByText('Run is incomplete · suite')).toBeVisible()
  await page.getByRole('button', { name: 'Refresh stored run' }).click()
  await expect(page.getByText('Stored regression run refreshed.')).toBeVisible()
  await page.getByLabel('Acknowledgement for Safety margin order').fill('Reviewed this regression.')
  await expect(page.getByRole('button', { name: 'Adopt policy' })).toBeEnabled()
})

test('a slow lookup of the stored run does not replace the run just made', async ({ page }) => {
  let releaseLookup = () => {}
  const lookup = new Promise<void>((resolve) => (releaseLookup = resolve))
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.endsWith('/policies')) return route.fulfill({ json: fixture.policies })
    if (path.endsWith('/policies/diff')) return route.fulfill({ json: fixture.diff })
    if (path.endsWith('/regression-runs') && request.method() === 'POST')
      return route.fulfill({ json: fixture.run })
    if (path.endsWith('/regression-runs')) {
      await lookup
      // The page may have dropped this request already.
      return route.fulfill({ json: { items: [] } }).catch(() => {})
    }
    return route.fulfill({ status: 404, json: { detail: 'Unexpected lab request' } })
  })

  await page.goto('/lab')
  await page.getByRole('button', { name: 'Run regression' }).click()
  await expect(page.getByText('Earlier fabric shortage')).toBeVisible()
  releaseLookup()
  await page.waitForTimeout(500)
  await expect(page.getByText('Earlier fabric shortage')).toBeVisible()
})

for (const mismatch of [
  { name: 'engine version', run: { ...fixture.run, engine_version: 'decision-v0' } },
  {
    name: 'baseline digest',
    run: { ...fixture.run, baseline_policy_digest: 'another-baseline' },
  },
]) {
  test(`a complete run with the wrong ${mismatch.name} cannot enable adoption`, async ({
    page,
  }) => {
    await page.route('**/api/v1/**', (route) => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path.endsWith('/policies')) return route.fulfill({ json: fixture.policies })
      if (path.endsWith('/policies/diff')) return route.fulfill({ json: fixture.diff })
      if (path.endsWith('/regression-runs') && request.method() === 'POST')
        return route.fulfill({ json: mismatch.run })
      if (path.endsWith('/regression-runs')) return route.fulfill({ json: { items: [] } })
      if (path.endsWith('/regression-runs/run-candidate-001'))
        return route.fulfill({ json: mismatch.run })
      return route.fulfill({ status: 404, json: { detail: 'Unexpected lab request' } })
    })

    await page.goto('/lab')
    await page.getByLabel('Candidate policy').selectOption('policy-candidate')
    await page.getByRole('button', { name: 'Run regression' }).click()
    await expect(page.getByText('Safety margin order', { exact: true })).toBeVisible()
    await page
      .getByLabel('Acknowledgement for Safety margin order')
      .fill('Reviewed this regression.')
    await expect(page.getByRole('button', { name: 'Adopt policy' })).toBeDisabled()
  })
}

test('the lab explains when there is no candidate policy', async ({ page }) => {
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/policies'))
      return route.fulfill({
        json: { adopted: 'policy-base', items: [fixture.policies.items[0]] },
      })
    return route.fulfill({ status: 404, json: { detail: 'Unexpected lab request' } })
  })

  await page.goto('/lab')
  await expect(page.getByText('No candidate policy is available.')).toBeVisible()
  await expect(page.getByText('Loading policy changes…')).toHaveCount(0)
})

test('a stored run for the selected candidate loads without running anything', async ({ page }) => {
  let started = 0
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    if (path.endsWith('/policies')) return route.fulfill({ json: fixture.policies })
    if (path.endsWith('/policies/diff')) return route.fulfill({ json: fixture.diff })
    if (path.endsWith('/regression-runs') && request.method() === 'POST') {
      started += 1
      return route.fulfill({ status: 401, json: { code: 'SIGN_IN_REQUIRED' } })
    }
    if (path.endsWith('/regression-runs')) {
      expect(new URL(request.url()).searchParams.get('candidate')).toBe('policy-candidate')
      expect(new URL(request.url()).searchParams.get('workspace_id')).toBe('public-demo')
      return route.fulfill({ json: { items: [fixture.run] } })
    }
    return route.fulfill({ status: 404, json: { detail: 'Unexpected lab request' } })
  })

  await page.goto('/lab')
  await expect(page.getByText('Showing the public synthetic demo.')).toBeVisible()
  await expect(page.getByText('Earlier fabric shortage')).toBeVisible()
  await expect(page.getByText('Latest stored regression run loaded.')).toBeVisible()
  await page.getByRole('button', { name: 'Run regression' }).click()
  await expect(page.getByText(/needs a signed-in member of a private workspace/)).toBeVisible()
  expect(started).toBe(1)
})

test('adoption refreshes the adopted policy and switching workspace clears the previous run', async ({
  page,
}) => {
  const adopted: Record<string, string> = { 'ws-a': 'policy-base', 'ws-b': 'policy-base' }
  const runWorkspaces: (string | null)[] = []
  await page.route('**/api/v1/**', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    const workspace = url.searchParams.get('workspace_id')
    if (path.endsWith('/auth/login'))
      return route.fulfill({
        json: {
          token: 'synthetic-owner',
          user: { id: 'owner', username: 'owner', display_name: 'Owner', role: 'owner' },
        },
      })
    if (path.endsWith('/workspaces'))
      return route.fulfill({
        json: {
          items: ['a', 'b'].map((id) => ({
            id: `ws-${id}`,
            name: `Factory ${id.toUpperCase()}`,
            visibility: 'private',
            role: 'owner',
          })),
        },
      })
    if (path.endsWith('/policies'))
      return route.fulfill({
        json: { ...fixture.policies, adopted: adopted[workspace ?? ''] ?? 'policy-base' },
      })
    if (path.endsWith('/policies/diff')) return route.fulfill({ json: fixture.diff })
    if (path.endsWith('/regression-runs')) {
      runWorkspaces.push(workspace)
      const items = workspace === 'ws-a' ? [fixture.run] : []
      return route.fulfill({ json: { items } })
    }
    if (path.endsWith('/adopt')) {
      adopted[workspace ?? ''] = 'policy-candidate'
      return route.fulfill({ json: { id: 'adoption-1', adopted_by: 'owner' } })
    }
    return route.fulfill({ status: 404, json: { detail: 'Unexpected lab request' } })
  })

  await page.goto('/lab')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByLabel('Username').fill('owner')
  await page.getByLabel('Password').fill('synthetic-password')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByLabel('Workspace').selectOption('ws-a')
  const acknowledgement = page.getByLabel('Acknowledgement for Safety margin order')
  await acknowledgement.fill('Reviewed in factory A.')

  await page.getByLabel('Workspace').selectOption('ws-b')
  await expect.poll(() => runWorkspaces.at(-1)).toBe('ws-b')
  await expect(acknowledgement).toHaveCount(0)
  await expect(page.getByText('Earlier fabric shortage')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Adopt policy' })).toBeDisabled()

  await page.getByLabel('Workspace').selectOption('ws-a')
  await expect(acknowledgement).toHaveValue('')
  await acknowledgement.fill('Reviewed again in factory A.')
  await page.getByRole('button', { name: 'Adopt policy' }).click()
  await expect(page.getByText('Policy adopted')).toBeVisible()
  await expect(page.getByText(/^Adopted: policy-candidate/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Adopt policy' })).toBeDisabled()
})
