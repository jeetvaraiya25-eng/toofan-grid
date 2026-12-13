import { webkit } from 'playwright'
import assert from 'node:assert/strict'
const b = await webkit.launch()
const p = await b.newPage({ viewport: { width: 820, height: 1050 }, reducedMotion: 'reduce' })
const base = 'http://localhost:3173/'
p.setDefaultTimeout(8000)
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
try {
  await p.goto(base)
  await p.getByRole('button', { name: 'Menu' }).click()
  await p.getByRole('link', { name: 'Signal' }).click()
  await p.waitForURL('**/#signal')
  await p.locator('#alloc').scrollIntoViewIfNeeded()
  await p.evaluate(() => scrollBy(0, innerHeight))
  await p.getByRole('button', { name: 'Bridge closed' }).click()
  await p.waitForFunction(() => document.querySelector('.lp').classList.contains('closed'))
  await p.getByRole('button', { name: 'Plan' }).click()
  await p.waitForFunction(() => !document.querySelector('.lp').classList.contains('closed'))
  await p.locator('.device img').scrollIntoViewIfNeeded()
  await p.waitForFunction(() => document.querySelector('.device img').naturalWidth > 0)
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await p.goto(base + 'inbox')
  await p.getByRole('combobox', { name: 'Source' }).selectOption('android_sms')
  await p.getByRole('searchbox').fill('Nilgiri')
  await p
    .getByRole('link', { name: /Inspect / })
    .first()
    .click()
  await p.getByText('Reveal private SMS').click()
  await p.getByText('Hide private SMS').click()
  await p.goto(base + 'verification?tab=contacts')
  await p.locator('main a[href^="/villages?id="]').first().click()
  await p.waitForLoadState('networkidle')
  assert.equal(await p.locator('[role=alert]').count(), 0)
  await p.route('**/bridge/evidence', (r) =>
    r.fulfill({
      json: { status: 'not_run', historical: null, revised: null, earlier: null, critical: null },
    }),
  )
  await p.goto(base + 'evidence')
  await p.getByText('Historical benchmark not run.').waitFor()
  assert.equal(await p.locator('.ev-track div').count(), 0)
  await p.unroute('**/bridge/evidence')
  await p.route(
    '**/bridge/evidence',
    (r) => r.fulfill({ status: 502, json: { error: { message: 'QA service unavailable' } } }),
    { times: 1 },
  )
  await p.reload()
  await p.getByText('Try again').click()
  await p.getByText('+12.26%').waitFor()
  await p.route('**/bridge/dashboard/summary', (r) => r.fulfill({ json: { disaster_event: null } }))
  await p.goto(base + 'command')
  await p.getByText(/No active event/).waitFor()
  assert.equal(await p.locator('.ops-stats').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    'WebKit navigation, reveal privacy, contacts, village, unavailable evidence, retry and empty dashboard passed',
  )
} finally {
  await b.close()
}
