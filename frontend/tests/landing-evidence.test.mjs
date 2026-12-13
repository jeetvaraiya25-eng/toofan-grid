// The landing page reads frozen fixtures. Recompute them from the frozen
// benchmark publications so a stale or hand-edited number fails the suite.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { evidence } from '../evidence.mjs'

const fixture = JSON.parse(await readFile('src/fixtures/evidence.json', 'utf8'))
const file = JSON.parse(await readFile('../benchmark/results/benchmarks.json', 'utf8'))
const revisedFile = JSON.parse(
  await readFile('../benchmark/results/benchmarks-2026-12-13-proportional-order.json', 'utf8'),
)
const allocation = JSON.parse(await readFile('src/fixtures/synthetic-allocation.json', 'utf8'))

test('landing evidence matches the pinned publications', async () => {
  const live = await evidence({
    status: 'available',
    results_present: true,
    git_revision: file.git_revision,
    generated_at: file.generated_at,
    revised_suite: {
      proportional_allocated_kits: revisedFile.strategies.proportional[0],
      historical_proportional_allocated_kits: fixture.earlier,
    },
  })
  assert.deepEqual(live.historical, fixture.historical)
  assert.equal(live.revised, fixture.revised)
  assert.deepEqual(live.critical, fixture.critical)
})

test('headline claims derive from the fixture', () => {
  const t = fixture.historical.totals
  assert.equal(t.optimisation.allocated, 1602)
  assert.equal(t.urgency_greedy.allocated, 1427)
  assert.equal(t.first_come_first_served.allocated, 1420)
  assert.equal(t.proportional.allocated, 897)
  assert.equal(fixture.revised, 1183)
  assert.equal(((1602 - 1427) / 1427 * 100).toFixed(2), '12.26')
  assert.equal(((228 - 168) / 228 * 100).toFixed(2), '26.32')
  assert.equal(t.optimisation.optimal, 50)
  const violations = Object.values(t).reduce((n, s) => n + s.violations, 0)
  assert.equal(violations, 0)
  const times = fixture.historical.times
  assert.equal(times.length, 50)
  assert.equal((times[24] + times[25]) / 2, 9.5)
})

test('allocation replay is a labelled synthetic simulation', () => {
  assert.match(allocation.provenance, /synthetic seed/)
  assert.equal(allocation.revision.mode, 'simulation')
  assert.equal(allocation.original.approval_means_delivery, false)
  assert.equal(allocation.original.constraint_violations.length, 0)
  const ids = new Set(allocation.network.nodes.map((n) => n.id))
  for (const e of allocation.network.edges) assert.ok(ids.has(e.from_node_id) && ids.has(e.to_node_id))
  assert.ok(allocation.network.edges.some((e) => e.id === allocation.closure.road_edge_id))
  assert.doesNotMatch(JSON.stringify(allocation), /raw_text|phone|actor_label/)
})
