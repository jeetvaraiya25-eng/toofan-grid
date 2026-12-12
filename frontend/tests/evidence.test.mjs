import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { evidence } from '../evidence.mjs'
const file = JSON.parse(await readFile('../benchmark/results/benchmarks.json', 'utf8'))
const index = {
  status: 'available',
  results_present: true,
  git_revision: file.git_revision,
  generated_at: file.generated_at,
}
test('published suite is aggregate only', async () => {
  const j = await evidence(index)
  assert.equal(j.historical.totals.optimisation.allocated, 1602)
  assert.equal(j.historical.totals.urgency_greedy.allocated, 1427)
  assert.equal(j.historical.times.length, 50)
  assert.doesNotMatch(JSON.stringify(j), /raw_text|phone_number|api_key|actor_label/)
})
test('changed publication identity fails closed', async () => {
  for (const override of [
    { generated_at: null },
    { git_revision: 'other' },
    { status: 'not_run' },
    { status: 'failed' },
    { results_present: false },
  ]) {
    assert.equal((await evidence({ ...index, ...override })).historical, null)
  }
})
test('independent historical and revised totals preserve zero', async () => {
  for (const v of [null, -1, 1.1, '23', true, undefined, Number.MAX_SAFE_INTEGER + 1, {}, []]) {
    for (const [a, b] of [
      [v, 0],
      [0, v],
    ]) {
      const j = await evidence({
        ...index,
        revised_suite: { historical_proportional_allocated_kits: a, proportional_allocated_kits: b },
      })
      assert.equal(j.earlier, a === 0 ? 0 : null)
      assert.equal(j.revised, b === 0 ? 0 : null)
    }
  }
})
test('revised study remains distinct from historical rows', async () => {
  const j = await evidence({
    ...index,
    revised_suite: { historical_proportional_allocated_kits: 897, proportional_allocated_kits: 1183 },
  })
  assert.equal(j.historical.totals.proportional.allocated, j.earlier)
  assert.equal(j.revised, 1183)
  assert.equal(j.critical.optimisation, 168)
  assert.equal(j.critical.urgency_greedy, 228)
})
