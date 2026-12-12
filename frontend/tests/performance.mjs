import { chromium } from 'playwright'
const browser = await chromium.launch({ channel: 'chrome' })
try {
  for (const path of ['', 'command']) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 } })
    await page.addInitScript(() => {
      window.metrics = { shift: 0 }
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) window.metrics.shift += e.value
      }).observe({ type: 'layout-shift', buffered: true })
      new PerformanceObserver((list) => {
        window.metrics.lcp = list.getEntries().at(-1).startTime
      }).observe({ type: 'largest-contentful-paint', buffered: true })
    })
    await page.goto('http://localhost:3173/' + path)
    await page.waitForSelector(path ? '.ops-map svg' : '.intro h1')
    await page.waitForTimeout(3000)
    console.log(
      '/' + path,
      await page.evaluate(() => ({
        ...window.metrics,
        fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
        resourceBytes: performance.getEntriesByType('resource').reduce((n, r) => n + r.transferSize, 0),
      })),
    )
    await page.close()
  }
} finally {
  await browser.close()
}
