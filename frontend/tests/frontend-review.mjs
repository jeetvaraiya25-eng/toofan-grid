// Read-only production review. Run with node tests/frontend-review.mjs.
import { chromium, webkit } from 'playwright'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
const home = 'http://localhost:3173'
const pages = ['command', 'inbox', 'verification', 'villages', 'resources', 'allocation', 'roads', 'evidence', 'audit']
const widths = [1024, 1280, 360, 390, 1440, 768, 375, 430, 1920]
const heights = [768, 800, 740, 844, 930, 1024, 812, 932, 1080]
const shots = 'tmp/freeze/screens'
const failures = []
const only = process.argv.slice(2).map(Number)
async function review(engine) {
  const browser = await engine.launch(engine === chromium ? { channel: 'chrome' } : {})
  try {
    for (const [i, width] of widths.entries()) {
      if (only.length && !only.includes(width)) continue
      const height = heights[i],
        id = engine.name() + '-' + width,
        dir = shots + '/' + id
      await mkdir(dir, { recursive: true })
      const p = await browser.newPage({ viewport: { width, height }, hasTouch: width <= 768, isMobile: width <= 768 })
      p.setDefaultTimeout(6500)
      const fail = (msg) => {
        failures.push(id + ' ' + msg)
        console.log('FAIL', id, msg)
      }
      p.on('pageerror', (e) => fail(e.message))
      const capture = async (key, fullPage = false) => {
        const info = await p.evaluate(() => {
          const overflow = document.documentElement.scrollWidth - innerWidth
          const broken = [...document.images].filter((el) => el.complete && !el.naturalWidth).length
          return { overflow, broken }
        })
        if (info.overflow > 1 || info.broken) fail(key + ' ' + JSON.stringify(info))
        if (width === 1440 || width === 390 || engine === webkit)
          await p.screenshot({ path: dir + '/' + key + '.jpg', quality: 84, fullPage })
      }
      try {
        await p.goto(home)
        await p.waitForSelector('.lp-world.ready')
        await p.waitForTimeout(2300)
        const sizes = await p.evaluate(() =>
          Array.from(document.querySelectorAll('[data-ch]'), (el) => [el.dataset.ch, el.offsetTop, el.offsetHeight]),
        )
        console.log(id, 'chapters', sizes.map((a) => a[2]).join(','))
        for (const [key, top, h] of sizes) {
          const f = {
            hero: 0,
            descent: 0.91,
            signal: 0.87,
            chamber: 0.87,
            alloc: 0.7,
            evidence: 0,
            reveal: 0.85,
            finale: 1,
          }[key]
          await p.evaluate((y) => scrollTo(0, y), top + Math.max(0, h - height) * f)
          await p.waitForTimeout(key === 'evidence' ? 1750 : 180)
          await capture(key)
          const collisions = await p.evaluate(() => {
            const box = (s) => document.querySelector(s)?.getBoundingClientRect()
            const nav = box('.lp-nav')
            const issues = []
            for (const s of [
              '.slab',
              '.hud',
              '.ch-copy',
              '.sig-copy',
              '.sig-phone',
              '.sig-gateway',
              '.sig-core',
              '.rv-copy',
              '.hero-copy',
              '.slab-foot',
            ]) {
              const el = document.querySelector(s),
                r = box(s)
              if (!r || r.bottom < 0 || r.top > innerHeight || Number(getComputedStyle(el).opacity) < 0.65) continue
              if (r.left < 0 || r.right > innerWidth + 1 || r.top < nav.bottom - 2 || r.bottom > innerHeight + 2)
                issues.push(s + ':' + Math.round(r.top) + '-' + Math.round(r.bottom))
            }
            return issues
          })
          if (collisions.length) console.log(id, key, 'inspect', collisions)
          if (key === 'signal' && (width === 390 || width === 1440)) {
            await p.evaluate((y) => scrollTo(0, y), top + (h - height) * 0.49)
            await p.waitForTimeout(220)
            await capture('transmission')
          }
          if (key === 'evidence') {
            if (!(await p.locator('.delta').innerText()).includes('12.26')) fail('missing gain')
            await p
              .locator('.crit')
              .first()
              .evaluate((el) => el.scrollIntoView({ block: 'center' }))
            await p.waitForTimeout(1750)
            await capture('comparison')
            await p.locator('.runtime').evaluate((el) => el.scrollIntoView({ block: 'center' }))
            await p.waitForTimeout(1750)
            const facts = await p.locator('.ev').innerText()
            for (const value of ['26.32', '9.5', '50/50', '2 SMS'])
              if (!facts.includes(value)) fail('missing result ' + value)
            await p.locator('.facts').evaluate((el) => el.scrollIntoView({ block: 'center' }))
            await p.waitForTimeout(180)
            await capture('results')
          }
        }
        assert.equal(await p.locator('footer nav a').count(), 8)
        if (width <= 1000) {
          await p.locator('.burger').click()
          await capture('story-menu')
          await p.keyboard.press('Escape')
          assert.ok(await p.locator('.burger').evaluate((el) => el === document.activeElement))
        }
        await p.goto(home + '/signin?returnTo=%2F%2Fexample.org')
        await p.waitForSelector('#operator-code')
        assert.equal(await p.locator('.access-visitor a').getAttribute('href'), '/command')
        await capture('signin')
        await p.locator('.access-visitor a').click()
        for (const slug of pages) {
          if (slug !== 'command') await p.goto(home + '/' + slug)
          await p.waitForSelector('.view > :not(.view-wait)')
          await p.waitForTimeout(slug === 'command' ? 950 : 420)
          await capture('dashboard-' + slug, true)
          if (await p.locator('[role=alert]').count()) fail(slug + ' unexpected alert')
          if (slug === 'command') {
            if (width <= 1180) {
              await p.locator('.rail-burger').click()
              await p.waitForTimeout(200)
              await capture('console-menu')
              assert.equal(await p.locator('.dock-nav a:visible').count(), 10)
              await p.keyboard.press('Escape')
              assert.ok(await p.locator('.rail-burger').evaluate((el) => el === document.activeElement))
            }
            const terrain = p.locator('.ov-map')
            await terrain.scrollIntoViewIfNeeded()
            await terrain.locator('.gm-village').first().waitFor()
            const [graph, villages] = await p.evaluate(async () =>
              Promise.all(
                ['road-network', 'villages?limit=200'].map(async (path) =>
                  (await fetch('/bridge/' + path, { headers: { 'X-Grid': 'local' } })).json(),
                ),
              ),
            )
            const counts = await terrain
              .locator('.gm')
              .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))
            assert.equal(counts.length, graph.nodes.length)
            for (const v of villages.data) {
              const name = graph.nodes.find((n) => n.village_id === v.id).name
              assert.ok(
                counts.some(
                  (t) =>
                    t.startsWith(name + ' ·') &&
                    (!v.verified_kit_demand || t.includes(' · ' + v.verified_kit_demand + ' verified kits')),
                ),
                'demand mismatch',
              )
            }
            const checkMap = async (selector) => {
              assert.ok(
                await terrain.evaluate((el, selector) => {
                  const box = el.querySelector('.atlas-stage').getBoundingClientRect()
                  return (
                    box.left >= 0 &&
                    box.right <= innerWidth + 1 &&
                    box.height <= innerHeight &&
                    Array.from(el.querySelectorAll(selector)).every((n) => {
                      const r = n.getBoundingClientRect(),
                        x = r.left + r.width / 2,
                        y = r.top + r.height / 2
                      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom
                    })
                  )
                }, selector),
                'Map bounds ' + selector,
              )
            }
            await checkMap('.gm')
            await capture('terrain')
            await terrain
              .locator('.gm-village')
              .first()
              .evaluate((el) => el.click())
            await p.waitForTimeout(600)
            await capture('popup')
            await p.keyboard.press('Escape')
            await terrain.getByRole('button', { name: 'Reset view' }).click()
            await terrain.getByRole('button', { name: 'Map layers' }).click()
            await p.waitForTimeout(200)
            await capture('layers')
            await p.keyboard.press('Escape')
            await terrain.getByRole('button', { name: 'Network', exact: true }).click()
            await terrain.locator('.atlas-node').first().waitFor()
            await p.waitForTimeout(180)
            assert.equal(await terrain.locator('.atlas-node').count(), graph.nodes.length)
            assert.equal(await terrain.locator('.atlas-road').count(), graph.edges.length)
            await checkMap('.atlas-node .hit')
            await capture('network')
            await terrain.getByRole('button', { name: 'Terrain', exact: true }).click()
            console.log(id, 'map', counts.length, graph.edges.length, villages.data.length)
          }
        }
        await p.goto(home + '/evidence?tab=carrier')
        await p.getByText('Two messages through the Android gateway').waitFor()
        await p.waitForTimeout(300)
        await capture('carrier', true)
        console.log(id, 'complete')
      } catch (e) {
        fail(p.url() + ' ' + e.message.slice(0, 200) + ' ' + e.stack.split('\n').find((s) => s.includes('mjs')))
      } finally {
        await p.close()
      }
    }
  } finally {
    await browser.close()
  }
}
await Promise.all([review(webkit), review(chromium)])
assert.deepEqual(failures, [])
