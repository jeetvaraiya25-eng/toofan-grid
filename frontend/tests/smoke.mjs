import { chromium, webkit } from 'playwright'
import { mkdir } from 'node:fs/promises'
const dir = 'tmp/screens'
await mkdir(dir, { recursive: true })
const errors = []
for (const engine of [chromium, webkit]) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  for (const width of [1440, 375]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 375 ? 812 : 920 },
      reducedMotion: width === 375 ? 'reduce' : 'no-preference',
    })
    const name = engine.name() + width
    p.on('pageerror', (e) => errors.push([name, p.url(), e.message]))
    p.on('console', (m) => {
      if (m.type() === 'error') errors.push([name, p.url(), m.text().slice(0, 90)])
    })
    p.on('response', (r) => {
      if (r.status() >= 400) errors.push([name, r.url(), r.status()])
    })
    for (const path of [
      'command',
      '',
      'inbox',
      'verification',
      'villages',
      'resources',
      'allocation',
      'roads',
      'evidence',
      'audit',
    ]) {
      await p.goto('http://localhost:3173/' + path)
      await p.waitForSelector('h1')
      await p.waitForLoadState('networkidle')
      await p.waitForTimeout(path ? 150 : 620)
      const info = await p.evaluate(() => [
        document.documentElement.scrollWidth,
        document.querySelectorAll('[role=alert]').length,
        Math.round(performance.getEntriesByType('navigation')[0].loadEventEnd),
        Math.round(performance.now()),
        document.querySelector('h1')?.textContent,
      ])
      if (info[0] > width || info[1]) errors.push([name, path, info])
      if (!path || path === 'command') console.log(name, path, info)
      await p.screenshot({ path: dir + '/' + name + '-' + (path || 'hero') + '.png' })
      if (!path) {
        for (const sel of ['.descent', '.signal', '.chamber', '.alloc', '.evidence', '.reveal', 'footer']) {
          await p.evaluate(
            (s) => document.querySelector(s).scrollIntoView({ block: 'center', behavior: 'instant' }),
            sel,
          )
          await p.waitForTimeout(width === 375 ? 170 : 1100)
          await p.screenshot({ path: dir + '/' + name + '-' + sel + '.png' })
        }
      }
    }
    await p.close()
  }
  await browser.close()
}
console.log('issues', errors)
process.exitCode = errors.length ? 1 : 0
