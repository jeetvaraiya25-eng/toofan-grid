// Read-only motion check for the local landing page. Run with node tests/cyclone-motion.mjs.
import assert from 'node:assert/strict'
import { webkit, chromium } from 'playwright'

for (const engine of [webkit, chromium]) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript(() => {
      window.losses = 0
      document.addEventListener('webglcontextlost', () => window.losses++, true)
    })
    await page.goto('http://localhost:3173/')
    await page.waitForSelector('.lp-world.ready', { timeout: 8000 })
    await page.waitForTimeout(2100)
    const eye = () => page.screenshot({ clip: { x: 738, y: 310, width: 280, height: 190 } })
    const moving = await eye()
    await page.waitForTimeout(440)
    assert.ok(!moving.equals(await eye()), 'The storm should move at rest')
    await page.getByRole('button', { name: 'Pause motion' }).click()
    await page.waitForTimeout(350)
    const paused = await eye()
    await page.waitForTimeout(440)
    assert.ok(paused.equals(await eye()), 'Pausing should freeze the storm')
    await page.getByRole('button', { name: 'Play motion' }).click()
    await page.waitForTimeout(440)
    assert.ok(!paused.equals(await eye()), 'The storm should resume')
    await page.evaluate(() => scrollTo(0, document.querySelector('#descent').offsetHeight * 0.51))
    await page.waitForTimeout(400)
    const close = () => page.screenshot({ clip: { x: 175, y: 290, width: 185, height: 190 } })
    const first = await close()
    await page.waitForTimeout(440)
    assert.ok(!first.equals(await close()), 'Cloud motion should continue after the dive')
    await page.evaluate(() => {
      const a = document.getElementById('alloc')
      scrollTo(0, a.offsetTop + (a.offsetHeight - innerHeight) * 0.6)
    })
    await page.waitForTimeout(400)
    for (const [i, set] of ['o', 'r'].entries()) {
      await page.locator('#alloc button[aria-pressed]').nth(i).click()
      await page.waitForFunction(
        (key) =>
          Array.from(document.querySelectorAll('[data-route]')).some(
            (el) => el.dataset.set === key && el.style.opacity === '1' && el.getTotalLength() > 0,
          ),
        set,
      )
    }
    assert.equal(await page.evaluate(() => window.losses), 0)
    assert.equal(await page.locator('.no-webgl').count(), 0)
    assert.deepEqual(errors, [])
    console.log(engine.name(), 'motion, pause, resume, dive and rerouting passed')
  } finally {
    await browser.close()
  }
}
