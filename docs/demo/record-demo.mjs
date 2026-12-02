// Records the v2 order-decision walkthrough from the public synthetic demo.
// Run from frontend/ (for its Playwright install): node ../docs/demo/record-demo.mjs [base-url]
import { mkdir, rename, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'

// Resolve Playwright from the working directory (frontend/), not from this file.
const require = createRequire(path.join(process.cwd(), 'package.json'))
const { chromium } = require('@playwright/test')

const base = process.argv[2] ?? 'https://frontend-tau-khaki-26.vercel.app'
const out = path.resolve(import.meta.dirname)
const raw = path.join(out, 'raw')
await mkdir(raw, { recursive: true })

const browser = await chromium.launch()
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 2,
  recordVideo: { dir: raw, size: { width: 1280, height: 800 } },
})
const page = await context.newPage()
page.setDefaultTimeout(150_000)
const pause = (ms) => page.waitForTimeout(ms)

await page.goto(base)
await page.getByRole('link', { name: 'POLO-221', exact: true }).waitFor()
await pause(1500)
await page.getByRole('link', { name: 'POLO-221', exact: true }).click()
await page.locator('#recommendation').getByText('ACCEPT', { exact: true }).waitFor()
await pause(1200)
await page.screenshot({ path: path.join(out, 'order-workbench.png') })
await page.mouse.wheel(0, 500)
await pause(1500)
await page.mouse.wheel(0, -500)

await page.getByRole('link', { name: 'Knowledge timeline' }).click()
const scrubber = page.getByRole('slider', { name: 'Knowledge-time cutoff' })
await scrubber.focus()
await scrubber.press('Home')
await page.getByText('Gate: READY').waitFor()
await pause(1500)
await scrubber.press('ArrowRight')
await page.getByText('Gate: CONFLICTING').waitFor()
await pause(1200)
await page.screenshot({ path: path.join(out, 'knowledge-timeline.png') })
await pause(600)
await scrubber.press('End')
await page.getByText('Gate: READY').waitFor()
await pause(1500)
await scrubber.press('Home')
await page.getByRole('button', { name: 'Open fact note-L-221-shade', exact: true }).click()
await page.getByRole('dialog').waitFor()
await pause(2200)
await page.getByRole('button', { name: 'Close fact details' }).click()

await page.getByRole('link', { name: 'Replay lab' }).click()
await page.getByText('Latest stored regression run loaded.').waitFor()
await pause(1200)
await page.screenshot({ path: path.join(out, 'replay-lab.png') })
await page.mouse.wheel(0, 600)
await pause(2000)

const video = page.video()
await context.close()
await browser.close()
await rename(await video.path(), path.join(out, 'walkthrough.webm'))
await rm(raw, { recursive: true, force: true })
console.log('recorded', out)
