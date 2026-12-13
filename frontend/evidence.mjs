// Supplement the benchmark index with aggregate metrics omitted by OpenAPI.
// Pin the supporting publications to bf720b4. A future run needs a fresh review
// before its quantities, sample descriptions or limitations can be published.
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const sources = {
  benchmarks: 'bd9586a711b04c25b104afac528e5a0c29bd568c2a9422f7c1f52ecaccad8a47',
  'benchmarks-2026-12-13-proportional-order':
    '8e2f97e4bda87034e75bd96b00bea4395cac8c442093c038a254bb9e65455d76',
  'duplicate-challenge-v3': '7abd6cfaa08af99a0fa59f170400ed92c1f0dc21bdea58f263d4ad812dd73f4f',
  'extraction-provenance-2026-12-13': '83de084596a7769035ac59f2fb200ad8603e282868ae5a7520b3634282a3b37b',
  'carrier-sms-2026-12-12': '7134a1cdf6b046a0bf9778874d87f7c26c6ab358b333e2367f959e50c013087d',
  'extraction-heldout-v3': '7abe1aeb4044778470a60a0f460eb960c221b7e0cbc324b5873344136faff053',
}
async function publication(name) {
  // Packaged copies live beside this module so a frontend-rooted Vercel deploy
  // can read them. The repository benchmark directory remains the local source.
  const locations = [
    new URL('./publications/' + name + '.json', import.meta.url),
    new URL('../benchmark/results/' + name + '.json', import.meta.url),
  ]
  for (const url of locations) {
    try {
      const file = await readFile(url)
      if (createHash('sha256').update(file).digest('hex') === sources[name]) return JSON.parse(file.toString())
    } catch {
      /* Try the next location. */
    }
  }
  return null
}

function suite(file, index) {
  if (
    !file ||
    index?.status !== 'available' ||
    !index.results_present ||
    index.git_revision !== file.git_revision ||
    index.generated_at !== file.generated_at
  )
    return null
  const rows = file.details.filter((r) => r.scenario_id.startsWith('suite-'))
  const totals = {}
  for (const strategy of new Set(rows.map((r) => r.strategy))) {
    const subset = rows.filter((r) => r.strategy === strategy)
    const sum = (key) => subset.reduce((n, r) => n + r[key], 0)
    totals[strategy] = {
      demand: sum('total_verified_demand'),
      allocated: sum('allocated_kits'),
      violations: sum('constraint_violation_count'),
      fairness: sum('fairness_shortfall_kits'),
      travel: sum('estimated_travel_time_min'),
      optimal: subset.filter((r) => r.solver_status === 'optimal').length,
    }
  }
  const times = rows
    .filter((r) => r.strategy === 'optimisation')
    .map((r) => r.solver_runtime_ms)
    .sort((a, b) => a - b)
  return { totals, times, attempted: file.extraction.attempted, completed: file.extraction.sample_size }
}

const count = (number) => (Number.isSafeInteger(number) && number >= 0 ? number : null)

export async function evidence(index) {
  const [original, revision, pairs, control, sms, heldout] = await Promise.all(
    Object.keys(sources).map(publication),
  )
  const historical = suite(original, index)
  const revised = count(index?.revised_suite?.proportional_allocated_kits)
  const earlier = count(index?.revised_suite?.historical_proportional_allocated_kits)
  return {
    status: index?.status === 'available' || index?.status === 'not_run' ? index.status : 'failed',
    historical,
    earlier,
    revised,
    critical:
      revision && revised === revision.strategies.proportional[0]
        ? Object.fromEntries(Object.entries(revision.strategies).map(([key, row]) => [key, row[1]]))
        : null,
    pairs: pairs && {
      n: pairs.result.n,
      precision: pairs.result.precision,
      recall: pairs.result.recall,
      f1: pairs.result.f1,
    },
    control: control && {
      n: control.dataset_size,
      rules: control.rules_only.field_matches,
      mock: control.postprocessed_schema_valid_payload.field_matches,
    },
    carrier: sms && {
      before: sms.demand.verified_kits_before_review,
      after: sms.demand.verified_kits_after_review,
      allocated: sms.allocation.total_allocated_kits,
      valid: sms.certificate.valid,
    },
    heldout: heldout && { attempted: heldout.attempted, valid: heldout.schema_valid_gemini },
  }
}
