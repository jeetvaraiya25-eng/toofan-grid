// Read-only checks against the local synthetic dashboard. Run with node tests/dashboard-motion.mjs.
import assert from 'node:assert/strict'
import { chromium, webkit } from 'playwright'

for (const engine of [webkit, chromium]) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    page.setDefaultTimeout(9000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    let summaries = 0
    page.on('request', (req) => {
      if (req.url().endsWith('/dashboard/summary')) summaries++
    })
    await page.goto('http://localhost:3173/command')
    const button = (name) => page.getByRole('button', { name, exact: true }).first()
    const marker = page.locator('.gm-village').first()
    await marker.waitFor()
    await page.locator('.geo-loading').waitFor({ state: 'hidden' })
    await marker.evaluate((el) => el.click())
    const popup = page.locator('.map-pop.pinned')
    await popup.waitFor()

    assert.equal(summaries, 1)
    const y = await page.evaluate(() => window.scrollY)
    const refresh = page.waitForResponse((r) => r.url().endsWith('/dashboard/summary'))

    const tracking = await page.evaluate(async () => {
      const samples = []
      for (let i = 0; i < 36; i++) {
        await new Promise(requestAnimationFrame)
        const tip = document.querySelector('.map-pop.pinned')
        const anchor = document.querySelector('.gm-village').parentElement.getBoundingClientRect()
        const pointer = tip.getBoundingClientRect().top + parseFloat(tip.style.getPropertyValue('--ay'))
        samples.push([anchor.y, Math.abs(pointer - anchor.y)])
      }
      return { travel: Math.abs(samples.at(-1)[0] - samples[0][0]), drift: Math.max(...samples.map((s) => s[1])) }
    })
    console.log(engine.name(), tracking)
    await refresh
    assert.ok(tracking.travel > 1 && tracking.drift < 2)
    await page.waitForTimeout(250)
    assert.equal(await popup.count(), 1)
    assert.equal(await page.evaluate(() => window.scrollY), y)
    await page.keyboard.press('Escape')
    await button('3D perspective').click()
    await page.waitForTimeout(700)
    await button('Reset view').click()
    await page.waitForTimeout(700)
    await button('Network').click()
    await button('Zoom in').click()
    await button('Reset view').click()
    await button('Terrain').click()
    await marker.waitFor()
    for (const slug of [
      'inbox',
      'verification',
      'villages',
      'resources',
      'allocation',
      'roads',
      'evidence',
      'audit',
      'command',
    ]) {
      await page
        .locator('.dock a[href="/' + slug + '"]')
        .first()
        .click()
      await page.waitForURL('**/' + slug)
      await page.locator('.view > :not(.view-wait)').first().waitFor()
      assert.equal(await page.evaluate(() => window.scrollY), 0)
    }
    assert.deepEqual(errors, [])
    console.log(engine.name(), 'navigation and refresh passed')
  } finally {
    await browser.close()
  }
}
