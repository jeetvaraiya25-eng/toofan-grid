import { useState } from 'react'
import { Activity, ArrowUpRight, ChartNoAxesColumn, FlaskConical, RadioTower, ScanText } from 'lucide-react'
import { useApi, type S, State } from './api'
import './evidence.css'

const strategies = ['optimisation', 'urgency_greedy', 'first_come_first_served', 'proportional'] as const
type Strategy = S['StrategyId']
type Total = {
  allocated: number
  demand: number
  violations: number
  fairness: number
  travel: number
  optimal: number
}
type Matches = Record<'kits' | 'safety' | 'urgency' | 'categories', number>
type Publication = {
  status: S['BenchmarkStatus']
  historical: {
    totals: Record<Strategy, Total>
    times: number[]
    attempted: number
    completed: number
  } | null
  earlier: number | null
  revised: number | null
  critical: Record<Strategy, number> | null
  pairs: { n: number; precision: number; recall: number; f1: number } | null
  carrier: { before: number; after: number; allocated: number; valid: boolean } | null
  heldout: { attempted: number; valid: number } | null
  control: { n: number; rules: Matches; mock: Matches } | null
}
const labels = [
  'OR-Tools CP-SAT',
  'Urgency-aware greedy',
  'First come, first served',
  'Proportional · historical',
  'Proportional · revised',
]
const repo = 'https://github.com/jeetvaraiya25-eng/toofan-grid/blob/bf720b43aae8b8ad9baf8b898761ca4db75590a4/'
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
const fmt = (n: unknown) => (count(n) ? n.toLocaleString('en-US') : 'Unavailable')
const percent = (n: unknown) =>
  typeof n === 'number' && n >= 0 && n <= 1 ? (100 * n).toFixed(2).replace(/\.00$/, '') + '%' : 'Unavailable'

function Source({ file, name }: { file: string; name: string }) {
  return (
    <a className="ev-source" href={repo + file} target="_blank" rel="noreferrer">
      {name} <ArrowUpRight size={15} />
    </a>
  )
}

function Bars({ names, values, ratio = false }: { names: string[]; values: unknown[]; ratio?: boolean }) {
  const max = ratio ? 1 : Math.max(1, ...values.filter(count))
  return (
    <div className="ev-bars">
      {names.map((name, i) => {
        const v = values[i]
        const valid = ratio ? typeof v === 'number' && v >= 0 && v <= 1 : count(v)
        return (
          <div key={name}>
            <div className="ev-line">
              <span>{name}</span>
              <strong>{ratio ? percent(v) : fmt(v)}</strong>
            </div>
            <div className="ev-track">
              {valid && typeof v === 'number' && <div style={{ width: (v / max) * 100 + '%' }} />}
            </div>
          </div>
        )
      })}
    </div>
  )
}

function Summary({ data }: { data: Publication }) {
  const [metric, setMetric] = useState('Allocated kits')
  const { historical: h, earlier, revised, critical } = data
  const isCritical = metric === 'Critical unmet'
  const values = isCritical
    ? strategies.map((k) => critical?.[k])
    : [
        h?.totals.optimisation.allocated,
        h?.totals.urgency_greedy.allocated,
        h?.totals.first_come_first_served.allocated,
        earlier,
        revised,
      ]
  const [model, greedy] = values
  const change = count(model) && count(greedy) && greedy > 0 ? ((model - greedy) / greedy) * 100 : null
  return (
    <div className="ev-summary">
      <div className="ev-controls">
        {['Allocated kits', 'Critical unmet'].map((m) => (
          <button type="button" key={m} aria-pressed={metric === m} onClick={() => setMetric(m)}>
            {m}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {change !== null && (
          <div className="ev-highlight">
            <b>
              {change > 0 ? '+' : ''}
              {change.toFixed(2)}%
            </b>
            <span>
              {isCritical ? 'critical kits left unmet' : 'kits allocated'} <br />
              vs. urgency-aware greedy
            </span>
          </div>
        )}
        {!h && !isCritical && (
          <p>
            {data.status === 'not_run'
              ? 'Historical benchmark not run.'
              : 'Historical suite unavailable or changed.'}
          </p>
        )}
        <Bars names={isCritical ? [...labels.slice(0, 3), labels[4]] : labels} values={values} />
        <p className="ev-note">
          {count(model) && count(greedy) && model !== greedy && (
            <>
              {fmt(Math.abs(model - greedy))} {model > greedy ? 'more' : 'fewer'}{' '}
              {isCritical ? 'critical kits left unmet' : 'kits allocated'} than urgency-aware greedy.{' '}
            </>
          )}
          {isCritical ? (
            'Revised synthetic suite · lower is better. Critical unmet counts unallocated kits at critical villages.'
          ) : (
            <>
              Synthetic suite
              {h && (
                <>
                  {' '}
                  · {h.times.length} scenarios · {fmt(h.totals.optimisation.demand)} kits requested
                </>
              )}
              . The revised baseline visits larger quotas first with the same fleet.
            </>
          )}
        </p>
      </div>
    </div>
  )
}

export function BenchmarkChart() {
  const q = useApi<Publication>('evidence')
  return (
    <div className="ev-public">
      <State q={q} />
      {q.data && <Summary data={q.data} />}
    </div>
  )
}

function Suite({ data }: { data: Publication }) {
  const h = data.historical
  const model = h?.totals.optimisation
  return (
    <>
      <div className="ev-grid">
        <section className="panel">
          <div className="ev-id">01 / Strategy comparison</div>
          <h2>Who gets a kit?</h2>
          <Summary data={data} />
          <Source file="docs/benchmark-methodology.md" name="Benchmark methodology" />
        </section>
        <section className="panel">
          <div className="ev-id">02 / Historical suite</div>
          <h2>Solver performance</h2>
          {h && model ? (
            <>
              <div className="ev-figures">
                <div>
                  <b>
                    {model.optimal}/{h.times.length}
                  </b>
                  Optimal
                </div>
                <div>
                  <b>{model.violations}</b>Hard violations
                </div>
                <div>
                  <b>{fmt(model.demand - model.allocated)}</b>Unmet kits
                </div>
                <div>
                  <b>{fmt(model.fairness)}</b>Fairness gap · kits
                </div>
              </div>
              <div className="ev-line">
                <Activity size={19} /> CP-SAT time <span>Fastest to slowest</span>
              </div>
              <div className="ev-hist" aria-label="Sorted solver runtimes in milliseconds">
                {h.times.map((time, i) => (
                  <span
                    key={i}
                    style={{ height: (time / Math.max(...h.times)) * 100 + '%' }}
                    title={time + ' ms'}
                  />
                ))}
              </div>
              <div className="ev-line">
                <span>Median {(h.times[24] + h.times[25]) / 2} ms</span>
                <span>P95 {h.times[47]} ms</span>
                <span>Max {h.times.at(-1)} ms</span>
              </div>
              <p>
                These times exclude API latency. The optimiser prioritises critical need even at a travel
                cost. First come, first served used {fmt(h.totals.first_come_first_served.travel)} trip
                minutes against {fmt(model.travel)} for CP-SAT.
              </p>
              <Source file="benchmark/results/benchmarks.json" name="Historical file" />
              <Source
                file="benchmark/results/benchmarks-2026-12-13-proportional-order.json"
                name="Revised file"
              />
            </>
          ) : (
            <p>Historical solver measurements unavailable.</p>
          )}
        </section>
      </div>
      <section className="panel">
        <div className="ev-id">03 / Mathematical model</div>
        <h2>One objective, four priorities</h2>
        <div className="ev-formula">
          min P₁ × critical unmet + P₂ × weighted noncritical unmet + P₃ × fairness gap + travel minutes
        </div>
        <div className="ev-grid">
          <p>
            Each coefficient makes a one-unit improvement outweigh every lower priority combined. The fairness
            target is half of each reachable village’s verified demand, rounded up. Unreachable requests
            remain unmet.
          </p>
          <p>
            All strategies face the same constraints. One vehicle takes one direct trip on an open path.
            Shipments stay within available stock, capacity and verified need. The optimiser can lose on total
            kits in individual scenarios.
          </p>
        </div>
        <p>
          The backend audit recorded 150 matches in 150 exhaustive checks. Those checks cover specific
          instances. Each plan’s independent certificate checks constraints and cannot prove global
          optimality.
        </p>
        <Source file="docs/optimization-model.md" name="Integer formulation" />
        <Source file="docs/backend-readiness-report.md" name="Exhaustive checks" />
      </section>
    </>
  )
}

function Scenarios() {
  const q = useApi<S['BenchmarkComparisons']>('benchmarks/comparisons')
  const [id, select] = useState('shortage-01')
  const [view, setView] = useState<
    'total_demand_coverage_ratio' | 'critical_demand_coverage_ratio' | 'worst_served_village_coverage_ratio'
  >('total_demand_coverage_ratio')
  const rows =
    q.data?.status === 'available' && Array.isArray(q.data.comparisons)
      ? q.data.comparisons.filter((r) => r?.data_origin === 'synthetic' && r.record_type === 'allocation')
      : []
  const ids = Array.from(new Set(rows.map((r) => r.scenario_id)))
  const current = ids.includes(id) ? id : ids[0]
  const match = strategies.map((strategy) =>
    rows.find((r) => r.scenario_id === current && r.strategy === strategy),
  )
  return (
    <section className="panel">
      <State q={q} />
      {ids.length === 0 ? (
        q.data && (
          <p>{q.data.status === 'not_run' ? 'Benchmark not run.' : 'Scenario comparisons unavailable.'}</p>
        )
      ) : (
        <>
          <div className="ev-id">Synthetic / Historical · {ids.length} cases including named fixtures</div>
          <div className="ev-select">
            <label>
              Scenario
              <select value={current} onChange={(e) => select(e.target.value)}>
                {ids.map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Coverage
              <select value={view} onChange={(e) => setView(e.target.value as typeof view)}>
                <option value="total_demand_coverage_ratio">All demand</option>
                <option value="critical_demand_coverage_ratio">Critical demand</option>
                <option value="worst_served_village_coverage_ratio">Worst served · reachable</option>
              </select>
            </label>
          </div>
          <Bars ratio names={labels.slice(0, 4)} values={match.map((r) => r?.[view])} />
          <p>All demand includes unreachable villages. A missing denominator makes coverage unavailable.</p>
          <div className="ev-table" tabIndex={0} role="region" aria-label="Scenario details">
            <table>
              <thead>
                <tr>
                  <th>Strategy</th>
                  <th>Status</th>
                  <th>Fairness gap · kits</th>
                  <th>Violations</th>
                  <th>Travel · min</th>
                  <th>Replan · ms</th>
                </tr>
              </thead>
              <tbody>
                {match.map((r, i) => (
                  <tr key={labels[i]}>
                    <td>{labels[i]}</td>
                    <td>{r?.solver_status ?? 'Unavailable'}</td>
                    <td>{fmt(r?.fairness_shortfall_kits)}</td>
                    <td>{fmt(r?.constraint_violation_count)}</td>
                    <td>{fmt(r?.estimated_travel_time_min)}</td>
                    <td>{fmt(r?.replanning_runtime_ms)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            Replanning time applies to a revision. Compare closure-01-original with closure-01 to see the loss
            of a critical route. Baseline feasibility only measures constraint compliance.
          </p>
        </>
      )}
    </section>
  )
}

function Language({ data }: { data: Publication }) {
  const extraction = useApi<S['BenchmarkScenario']>('benchmarks/scenarios/extraction-01')
  const duplicates = useApi<S['BenchmarkScenario']>('benchmarks/scenarios/duplicates-01')
  const raw = extraction.data?.status === 'available' ? extraction.data.metrics : null
  const pair = duplicates.data?.status === 'available' ? duplicates.data.metrics : null
  const { historical: h, control, pairs, heldout } = data
  const original =
    raw?.record_type === 'extraction' && raw.data_origin === 'synthetic' ? raw.field_accuracy : null
  return (
    <div className="ev-grid">
      <section className="panel">
        <div className="ev-id">Synthetic / Extraction</div>
        <h2>What did the message say?</h2>
        <State q={extraction} />
        {original && h ? (
          <>
            <p>
              Historical Gemini pipeline · {h.completed} of {h.attempted} held-out calls completed. Field
              accuracy excludes {h.attempted - h.completed} rate-limited calls.
            </p>
            <Bars
              ratio
              names={['Village', 'Safety', 'Kit quantity', 'Need category', 'Urgency']}
              values={[
                original.village,
                original.safety,
                original.kit_quantity,
                original.need_category,
                original.urgency,
              ]}
            />
          </>
        ) : (
          extraction.data && (
            <p>
              {extraction.data.status === 'not_run'
                ? 'Extraction benchmark not run.'
                : 'Historical scores unavailable.'}
            </p>
          )
        )}
        <h3>Separate held-out set · v3</h3>
        <p>
          {heldout ? (
            <>
              Gemini returned {heldout.valid} schema-valid responses in {heldout.attempted} attempts. Schema
              validity alone says nothing about field accuracy.
            </>
          ) : (
            'v3 results unavailable.'
          )}
        </p>
        {control ? (
          <>
            <p>
              On the same {control.n} texts, a separate test used rules alone and a mock provider with
              deterministic grounding. Neither column measures raw Gemini accuracy.
            </p>
            <table>
              <thead>
                <tr>
                  <th>Matches</th>
                  <th>Rules</th>
                  <th>Mock + rules</th>
                </tr>
              </thead>
              <tbody>
                {(Object.keys(control.rules) as (keyof Matches)[]).map((k) => (
                  <tr key={k}>
                    <td>{k}</td>
                    <td>
                      {control.rules[k]}/{control.n}
                    </td>
                    <td>
                      {control.mock[k]}/{control.n}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : (
          <p>Control study unavailable.</p>
        )}
        <Source file="benchmark/results/extraction-provenance-2026-12-13.json" name="Control study" />
      </section>
      <section className="panel">
        <div className="ev-id">Synthetic / Duplicate suggestions</div>
        <h2>One incident or two?</h2>
        <State q={duplicates} />
        <p>
          Historical pairs shared place markers with the rule, limiting how well this score predicts
          performance elsewhere.
        </p>
        {pair?.record_type === 'duplicates' && pair.data_origin === 'synthetic' ? (
          <Bars ratio names={['Precision', 'Recall', 'F1']} values={[pair.precision, pair.recall, pair.f1]} />
        ) : (
          duplicates.data && (
            <p>
              {duplicates.data.status === 'not_run'
                ? 'Duplicate benchmark not run.'
                : 'Historical scores unavailable.'}
            </p>
          )
        )}
        <h3>Held-out challenge · v3</h3>
        {pairs ? (
          <>
            <p>
              The original evaluation scored {pairs.n} pairs once. A positive needs the same village, a
              six-hour window and the same incident.
            </p>
            <Bars
              ratio
              names={['Precision', 'Recall', 'F1']}
              values={[pairs.precision, pairs.recall, pairs.f1]}
            />
            <p>
              The later rule adjustment reused those pairs. That rescore is a tuned result. A person must
              confirm each link before it changes demand.
            </p>
          </>
        ) : (
          <p>Challenge unavailable.</p>
        )}
        <Source file="benchmark/results/duplicate-challenge-v3.json" name="Original challenge" />
        <Source file="docs/backend-readiness-report.md" name="Rescore notes" />
      </section>
    </div>
  )
}

function Carrier({ data }: { data: Publication }) {
  const c = data.carrier
  const plans = useApi<S['AllocationRunPage']>('allocation-runs?limit=200')
  const retest = plans.data?.data.find(
    (r) =>
      r.actor_label === 'Physical retest' &&
      r.mode === 'operational' &&
      r.total_verified_demand_kits === 100 &&
      r.total_allocated_kits === 90 &&
      r.village_coverage.some((v) => v.village_name.endsWith('Nilgiri Halt') && v.unmet_kits === 6),
  )
  const observations = useApi<S['AllocationBottlenecks']>(
    retest ? 'allocation-runs/' + retest.id + '/bottlenecks' : null,
  )
  const depots = observations.data?.resources
  return (
    <section className="panel">
      <div className="ev-id">Physical carrier / Synthetic requests</div>
      <h2>Two messages through the Android gateway</h2>
      <p>
        These demonstrations used carrier SMS with cellular service and an internet-connected gateway. They
        establish individual deliveries to the gateway. Current availability and real disaster performance
        remain unknown.
      </p>
      <div className="ev-grid">
        <div>
          <h3>Danpur · stored record</h3>
          {c ? (
            <>
              <div className="ev-formula">
                {c.before} → {c.after} verified kits
              </div>
              <p>
                The first signed message used language model extraction. A reviewer verified the request. The
                solver allocated {c.allocated} kits. The independent constraint check was{' '}
                {c.valid ? 'valid' : 'invalid'}.
              </p>
            </>
          ) : (
            <p>Stored record unavailable.</p>
          )}
          <Source file="benchmark/results/carrier-sms-2026-12-12.json" name="Sanitised carrier record" />
        </div>
        <div>
          <h3>Nilgiri Halt · owner’s retest log</h3>
          <div className="ev-formula">94 → 100 verified kits</div>
          <p>
            One signed message created one report. The deterministic fallback read six kits. Demand rose only
            after human review. The failure category was lost, Gemini did not run and a funded Featherless
            completion remains unverified.
          </p>
          <p>
            The recorded proposal allocated 90 of 100 kits with 205 in stock. Both Danpur (4 unmet) and
            Nilgiri Halt (6 unmet) were reachable. CP-SAT returned optimal in 5 ms with zero certificate
            violations.
          </p>
          <p>
            The owner recorded this separate retest after the published file. The log records a proposed plan.
            No dispatch or delivery follows from approval.
          </p>
          <State q={plans} />
          <State q={observations} />
          {retest && (
            <>
              <p>
                Stored plan · {retest.solver_status} · {retest.approval_status} · fairness gap{' '}
                {retest.fairness_shortfalls.reduce((sum, x) => sum + x.shortfall_kits, 0)} kits
              </p>
              {depots &&
                depots.length > 0 &&
                depots.every((d) => d.vehicles_exhausted === true && d.inventory_exhausted === false) && (
                  <p>
                    Every warehouse used its entire fleet and still held stock. Run a copied solve to test how
                    a vehicle or extra capacity changes the result.
                  </p>
                )}
              <a href={'/allocation?run=' + retest.id}>Inspect this allocation →</a>
            </>
          )}
          {plans.data && !retest && <p>Matching retest unavailable in the latest 200 plans.</p>}
        </div>
      </div>
    </section>
  )
}

const pages = [
  ['Allocation', ChartNoAxesColumn],
  ['Scenarios', FlaskConical],
  ['Extraction & duplicates', ScanText],
  ['Carrier SMS', RadioTower],
] as const
export function Evidence() {
  const [page, setPage] = useState(() =>
    new URLSearchParams(location.search).get('tab') === 'carrier' ? 'Carrier SMS' : 'Allocation',
  )
  const q = useApi<Publication>('evidence')
  return (
    <div className="ev-lab">
      <div className="ev-switch">
        {pages.map(([label, Icon]) => (
          <button type="button" key={label} onClick={() => setPage(label)} aria-pressed={label === page}>
            <Icon size={17} />
            {label}
          </button>
        ))}
      </div>
      {page === 'Scenarios' ? (
        <Scenarios />
      ) : (
        <>
          <State q={q} />
          {q.data &&
            (page === 'Allocation' ? (
              <Suite data={q.data} />
            ) : page === 'Carrier SMS' ? (
              <Carrier data={q.data} />
            ) : (
              <Language data={q.data} />
            ))}
        </>
      )}
    </div>
  )
}
