import { api, useApi, State, type S } from './api'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Network } from './Ops'
import { Atlas } from './console/Atlas'
import { Flow } from './console/Flow'
import { Bar, Num, Ring, Seg, Skeleton } from './console/ui'
import { param } from './console/router'
import './plans.css'

type Run = S['AllocationRun']
type Warehouse = S['Warehouse']
type Graph = S['RoadNetwork']
type Change = S['Disruption']
const levels = ['critical', 'high', 'medium', 'low', 'unknown'] as const
const pct = (x: number | null) =>
  x == null ? '—' : x.toLocaleString('en', { style: 'percent', maximumFractionDigits: 2 })
const short = (s: string) => s.slice(0, 8)
const label = (s: string) => s.replaceAll('_', ' ')
const accessible = (x: boolean) => (x ? 'Reachable' : 'Unreachable')
const usable = (r: Run) => ['feasible', 'optimal'].includes(r.solver_status)
const gap = (r: Run) =>
  usable(r) ? r.fairness_shortfalls.reduce((sum, v) => sum + v.shortfall_kits, 0) : '—'
const depot = (r: Run, id: string) =>
  r.input_snapshot.warehouses.find((w) => w.warehouse_id === id)?.warehouse_name ?? id
function edgeName(graph: Graph, id: string) {
  const e = graph.edges.find((x) => x.id === id)
  const place = (node: string) => graph.nodes.find((x) => x.id === node)?.name ?? short(node)
  return e ? [place(e.from_node_id), e.bidirectional ? '↔' : '→', place(e.to_node_id)].join(' ') : id
}

function Grid({
  titles,
  rows,
  empty = 'No rows recorded',
}: {
  titles: ReactNode[]
  rows: ReactNode[][]
  empty?: string
}) {
  if (!rows.length) return <p>{empty}</p>
  return (
    <div className="plan-grid" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {titles.map((t, i) => (
              <th key={i} scope="col">
                {t}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{cell ?? '—'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Meter({ value, total }: { value: number; total: number }) {
  return (
    <div className="plan-meter">
      {value} / {total}
      {total > 0 && (
        <div aria-hidden>
          <span style={{ width: (100 * value) / total + '%' }} />
        </div>
      )}
    </div>
  )
}

function Metrics({ items }: { items: Record<string, ReactNode> }) {
  return (
    <dl className="plan-metrics">
      {Object.entries(items).map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{typeof value === 'number' ? <Num value={value} /> : (value ?? '—')}</dd>
        </div>
      ))}
    </dl>
  )
}

function Actor() {
  return (
    <label>
      Actor label
      <input name="actor" required maxLength={80} pattern=".*\S.*" placeholder="Role or initials" />
    </label>
  )
}

function Quantity({
  title,
  name,
  value,
  max,
}: {
  title: string
  name: string
  value?: number
  max?: number
}) {
  return (
    <label>
      {title}
      <input
        type="number"
        min={0}
        step={1}
        max={max ?? Number.MAX_SAFE_INTEGER}
        name={name}
        defaultValue={value}
        required
      />
    </label>
  )
}

function useAction() {
  const guard = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  async function execute(fn: () => Promise<string>) {
    if (guard.current) return
    guard.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      setNotice(await fn())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed. Refresh before retrying.')
    } finally {
      guard.current = false
      setBusy(false)
    }
  }
  return {
    busy,
    execute,
    feedback: (
      <>
        {error && (
          <p role="alert" className="plan-warn">
            {error}
          </p>
        )}
        {(busy || notice) && <p role="status">{busy ? 'Processing…' : notice}</p>}
      </>
    ),
  }
}
function data(event: FormEvent<HTMLFormElement>) {
  event.preventDefault()
  const form = new FormData(event.currentTarget)
  return (name: string) => String(form.get(name) ?? '').trim()
}

function DepotEditor({ w, refresh }: { w: Warehouse; refresh: () => void }) {
  const [field, setField] = useState<'inventory' | 'fleet'>('inventory')
  const action = useAction()
  function save(e: FormEvent<HTMLFormElement>) {
    const read = data(e)
    const actor_label = read('actor')
    const update =
      field === 'inventory'
        ? ({ inventory_kits: +read('stock'), actor_label } satisfies S['InventoryPatch'])
        : ({
            vehicle_count: +read('vehicles'),
            vehicle_capacity_kits: +read('capacity'),
            actor_label,
          } satisfies S['FleetPatch'])
    if (!confirm(`Update operational ${field} for ${w.name}? Existing plans will not be recalculated.`))
      return
    action.execute(async () => {
      const saved = await api<Warehouse>(`warehouses/${w.id}/${field}`, 'PATCH', update)
      refresh()
      return `${saved.name} updated. Existing plans are unchanged.`
    })
  }
  return (
    <details className="panel">
      <summary>Edit operational resources</summary>
      <p>Each save updates one resource. Existing plans keep their original inputs.</p>
      <form onSubmit={save}>
        <fieldset className="plan-form" disabled={action.busy}>
          <label>
            Resource
            <select
              value={field}
              onChange={(e) => setField(e.target.value === 'fleet' ? 'fleet' : 'inventory')}
            >
              <option value="inventory">Inventory</option>
              <option value="fleet">Fleet</option>
            </select>
          </label>
          {field === 'inventory' ? (
            <Quantity name="stock" title="Stock · kits" value={w.inventory_kits} />
          ) : (
            <>
              <Quantity name="vehicles" title="Vehicles" value={w.vehicle_count} />
              <Quantity name="capacity" title="Kits per vehicle" value={w.vehicle_capacity_kits} />
            </>
          )}
          <Actor />
          <button>Save {field}</button>
        </fieldset>
        {action.feedback}
      </form>
    </details>
  )
}

export function Resources() {
  const supply = useApi<S['WarehousePage']>('warehouses?limit=200')
  const demand = useApi<S['VerifiedDemand']>('demand/verified')
  const map = useApi<Graph>('road-network')
  const [selected, select] = useState('')
  const all = supply.data?.data
  const current = all?.find((x) => x.id === selected) ?? all?.[0]
  return (
    <div className="plan-stack">
      <State q={supply} />
      <State q={demand} />
      {supply.loading && <Skeleton rows={6} h={48} />}
      {all && (
        <Metrics
          items={{
            'Stock · kits': all.reduce((n, w) => n + w.inventory_kits, 0),
            Vehicles: all.reduce((n, w) => n + w.vehicle_count, 0),
            'Fleet capacity · kits': all.reduce((n, w) => n + w.vehicle_count * w.vehicle_capacity_kits, 0),
            'Verified demand · kits': demand.data?.total_verified_kits,
          }}
        />
      )}
      {all && all.length > 0 && (
        <div className="depots" role="list" aria-label="Warehouses">
          {all.map((w) => {
            const fleet = w.vehicle_count * w.vehicle_capacity_kits
            const out = Math.min(w.inventory_kits, fleet)
            // one scale for every warehouse, so silos compare across cards
            const max = Math.max(1, ...all.map((x) => Math.max(x.inventory_kits, x.vehicle_count * x.vehicle_capacity_kits)))
            const limit = fleet < w.inventory_kits ? 'fleet-limited' : fleet > w.inventory_kits ? 'stock-limited' : 'balanced'
            return (
              <button
                key={w.id}
                role="listitem"
                className={'depot' + (current?.id === w.id ? ' on' : '')}
                aria-pressed={current?.id === w.id}
                onClick={() => select(w.id)}
              >
                <span className="depot-name">{w.name.replace(/^Synthetic /, '')}</span>
                <span className="depot-body">
                  <span className="depot-lead">
                    <small>Can leave</small>
                    <b>≤ {out}</b>
                    <small>kits · {limit}</small>
                  </span>
                  <span className="silos" aria-hidden>
                    {(
                      [
                        ['Stock', w.inventory_kits, 'stock'],
                        ['Fleet', fleet, 'fleet'],
                      ] as const
                    ).map(([k, v, c]) => (
                      <span key={k} className={'silo ' + c}>
                        <span className="silo-t">
                          <i style={{ height: (100 * v) / max + '%' }} />
                          <em style={{ bottom: (100 * out) / max + '%' }} />
                        </span>
                        <b className="mono">{v}</b>
                        <small>{k}</small>
                      </span>
                    ))}
                  </span>
                </span>
                <span className="depot-foot">
                  {w.vehicle_count} vehicles × {w.vehicle_capacity_kits} kits · line marks what can leave
                </span>
                <span className="sr">
                  Stock {w.inventory_kits} kits, fleet capacity {fleet} kits, at most {out} kits can leave
                </span>
              </button>
            )
          })}
        </div>
      )}
      <div className="plan-split">
        <div>
          <State q={map} />
          {map.data && <Network network={map.data} onWarehouse={select} />}
        </div>
        <div className="plan-stack">
          {all?.length === 0 && <p>No warehouses in this event.</p>}
          {current && (
            <>
              <div className="panel">
                <label>
                  Inspect warehouse
                  <select value={current.id} onChange={(e) => select(e.target.value)}>
                    {all?.map((w) => (
                      <option value={w.id} key={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>
                <h3>{current.inventory_kits} kits in stock</h3>
                <p>
                  {current.vehicle_count} vehicles × {current.vehicle_capacity_kits} kits each
                </p>
                <p>
                  At most{' '}
                  {Math.min(current.inventory_kits, current.vehicle_count * current.vehicle_capacity_kits)}{' '}
                  kits can leave this warehouse before route and demand constraints.
                </p>
                <small>Updated {time(current.updated_at)}</small>
              </div>
              <DepotEditor key={current.id} w={current} refresh={supply.refresh} />
            </>
          )}
        </div>
      </div>
      {all && (
        <section className="panel">
          <h3>Inventory and transport</h3>
          <Grid
            titles={['Warehouse', 'Stock · kits', 'Vehicles', 'Kits / vehicle', 'Fleet capacity · kits']}
            rows={all.map((w) => [
              w.name,
              w.inventory_kits,
              w.vehicle_count,
              w.vehicle_capacity_kits,
              w.vehicle_count * w.vehicle_capacity_kits,
            ])}
          />
          <p>
            One direct trip per vehicle. Unused transport capacity at one warehouse cannot move stock from
            another.
          </p>
        </section>
      )}
      {demand.data && (
        <section className="panel">
          <h3>Verified demand</h3>
          <Grid
            titles={['Village', 'Verified kits', 'Urgency', 'Access']}
            rows={demand.data.by_village.map((x) => [
              x.village_name,
              x.verified_kits,
              x.urgency,
              accessible(x.reachable),
            ])}
            empty="No verified demand."
          />
        </section>
      )}
    </div>
  )
}

function NewPlan({ onCreated, onCancel }: { onCreated: (run: Run) => void; onCancel: () => void }) {
  const params = useApi<S['AllocationParameterInfo']>('allocation-parameters')
  const active = useApi<S['DisasterEventEnvelope']>('disaster-events/active')
  const action = useAction()
  const event = active.data?.data,
    p = params.data
  function create(e: FormEvent<HTMLFormElement>) {
    const read = data(e)
    if (!event || !p) return
    action.execute(async () => {
      const weights = { ...p.urgency_weights }
      levels.forEach((k) => (weights[k] = +read(k)))
      if (levels.some((k, i) => i > 0 && weights[k] > weights[levels[i - 1]]))
        throw new Error(p.urgency_weight_bounds.order)
      const run = await api<Run>('allocation-runs', 'POST', {
        disaster_event_id: event.id,
        actor_label: read('actor'),
        fairness_target_ratio: +read('fairness'),
        urgency_weights: weights,
      } satisfies S['CreateAllocationRequest'])
      onCreated(run)
      return `Stored run ${short(run.id)} · ${run.solver_status}`
    })
  }
  return (
    <section className="panel">
      <div className="plan-row plan-between">
        <h3>New operational recommendation</h3>
        <button disabled={action.busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <State q={active} />
      <State q={params} />
      {active.data?.data === null && <p>No active event.</p>}
      {p && event && (
        <form onSubmit={create}>
          <p>
            {event.name} · {event.data_origin} · Current verified demand, stock, fleet and roads. One direct
            trip per vehicle.
          </p>
          <fieldset disabled={action.busy} className="plan-form">
            <label>
              Fairness ratio
              <input
                type="number"
                name="fairness"
                min={p.fairness_target_ratio.minimum}
                max={p.fairness_target_ratio.maximum}
                step={p.fairness_target_ratio.step}
                defaultValue={p.fairness_target_ratio.default}
                required
              />
            </label>
            {levels.map((k) => (
              <label key={k}>
                {k} weight
                <input
                  type="number"
                  name={k}
                  min={p.urgency_weight_bounds.minimum}
                  max={p.urgency_weight_bounds.maximum}
                  defaultValue={p.urgency_weights[k]}
                  required
                />
              </label>
            ))}
          </fieldset>
          <p>
            {p.urgency_weight_bounds.order}. Critical demand always takes priority. Fairness applies only to
            reachable villages.
          </p>
          <fieldset disabled={action.busy} className="plan-form">
            <Actor />
            <button className="primary">Generate recommendation</button>
          </fieldset>
        </form>
      )}
      {action.feedback}
    </section>
  )
}

function Review({ run, onDecision }: { run: Run; onDecision: (r: Run) => void }) {
  const action = useAction()
  const canApprove = usable(run) && run.mode === 'operational' && run.live_inputs_changed === false
  function decide(e: FormEvent<HTMLFormElement>) {
    const read = data(e)
    const decision = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null)?.value
    if (decision !== 'reject' && decision !== 'approve') return
    if (decision === 'approve' && !canApprove) return
    if (
      !confirm(
        `Record “${decision}” for ${run.mode} run ${short(run.id)}? This decision is retained in history. No kits will be dispatched.`,
      )
    )
      return
    action.execute(async () => {
      const updated = await api<Run>(`allocation-runs/${run.id}/approval`, 'POST', {
        decision,
        actor_label: read('actor'),
      } satisfies S['ApprovalRequest'])
      onDecision(updated)
      return `Run ${short(updated.id)} · ${updated.approval_status}`
    })
  }
  return (
    <section className="panel" id="decision">
      <h3>Operator decision · {run.approval_status}</h3>
      <p>
        Approval adopts a recommendation. It does not consume stock, dispatch vehicles or record delivery.
        Prior approvals stay in history.
      </p>
      {run.mode === 'simulation' && <p className="plan-warn">Simulations cannot be approved.</p>}
      {run.approval_status === 'proposed' && (
        <form onSubmit={decide}>
          <fieldset disabled={action.busy} className="plan-form">
            <Actor />
            <button type="submit" value="approve" className="primary" disabled={!canApprove}>
              Approve plan
            </button>
            <button type="submit" value="reject">
              Reject plan
            </button>
          </fieldset>
        </form>
      )}
      {action.feedback}
    </section>
  )
}

function Counterfactuals({ r }: { r: Run }) {
  const [result, setResult] = useState<S['AllocationCounterfactuals']>()
  const action = useAction()
  return (
    <div>
      <h3 id="counterfactuals">Counterfactuals</h3>
      <p>
        Test more stock, capacity, vehicles and any closed roads in copied solves. Operations remain
        unchanged.
      </p>
      <button
        disabled={action.busy}
        onClick={() =>
          action.execute(async () => {
            setResult(undefined)
            setResult(
              await api<S['AllocationCounterfactuals']>(
                `allocation-runs/${r.id}/counterfactuals`,
                'POST',
                undefined,
              ),
            )
            return ''
          })
        }
      >
        Run counterfactuals
      </button>
      {action.feedback}
      {result && (
        <>
          <p>
            {result.baseline_allocated_kits} kits in the baseline. {result.ranking}
          </p>
          <Grid
            titles={[
              'Intervention',
              'Warehouse',
              'Input change',
              'Solver',
              'Allocated',
              'Kit change',
              'Violations',
              'Time · ms',
            ]}
            rows={result.scenarios.map((x) => [
              field(x.name),
              typeof x.target_warehouse_id === 'string' ? depot(r, x.target_warehouse_id) : '—',
              typeof x.target_before === 'number' && typeof x.target_after === 'number'
                ? `${x.target_before} → ${x.target_after}`
                : '—',
              field(x.solver_status),
              field(x.allocated_kits),
              typeof x.allocated_kits_delta === 'number' ? delta(x.allocated_kits_delta) : 'Unmeasured',
              field(x.violation_count),
              field(x.solver_runtime_ms),
            ])}
            empty="No interventions returned."
          />
          <p>{result.limitations} The API does not report fairness for these trials.</p>
        </>
      )}
    </div>
  )
}

// Additional properties on insight objects are untyped by the published contract.
const field = (value: unknown) =>
  typeof value === 'string' ? label(value) : typeof value === 'number' ? value : '—'
const delta = (n: number) => (n > 0 ? '+' + n : String(n))
const flag = (v: unknown) => (v === true ? 'Yes' : v === false ? 'No' : '—')
const time = (s: string) =>
  new Date(s).toLocaleString('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'medium',
    timeZone: 'Asia/Kolkata',
  }) + ' IST'

function Analysis({ r }: { r: Run }) {
  const root = 'allocation-runs/' + r.id
  const exp = useApi<S['AllocationExplanation']>(root + '/explanation')
  const bottlenecks = useApi<S['AllocationBottlenecks']>(root + '/bottlenecks')
  const check = useApi<S['AllocationCertificate']>(root + '/certificate')
  const cert = check.data
  return (
    <>
      <section className="panel" id="certificate">
        <h3>Constraint certificate</h3>
        <State q={check} />
        {cert && (
          <>
            <div className="plan-row">
              <b className={cert.valid ? 'plan-good' : 'plan-warn'}>{cert.valid ? 'Valid' : 'Invalid'}</b>
              <span>{cert.violation_count} violations</span>
              <span>{label(cert.certificate_kind)}</span>
            </div>
            {Array.isArray(cert.violations) &&
              cert.violations.map((v, i) => (
                <p key={i}>
                  {field(v?.code)} · {field(v?.message)}
                </p>
              ))}
            <p>{cert.limitations}</p>
            <small className="hash">Snapshot SHA-256 · {cert.snapshot_sha256}</small>
          </>
        )}
      </section>
      <section className="panel">
        <h3>Bottlenecks</h3>
        <State q={bottlenecks} />
        {bottlenecks.data && (
          <>
            <Grid
              titles={['Warehouse', 'Stock exhausted', 'Fleet exhausted']}
              rows={bottlenecks.data.resources.map((x) => [
                field(x.warehouse_name),
                flag(x.inventory_exhausted),
                flag(x.vehicles_exhausted),
              ])}
            />
            <p>{bottlenecks.data.limitations}</p>
          </>
        )}
        <h3>Village observations</h3>
        <State q={exp} />
        {exp.data && (
          <>
            <Grid
              titles={['Village', 'Unmet kits', 'Observation']}
              rows={exp.data.villages.map((x) => [
                field(x.village_name),
                field(x.unmet_kits),
                Array.isArray(x.reason_codes) ? x.reason_codes.map(field).join(' · ') : '—',
              ])}
            />
            <p>{exp.data.limitations}</p>
          </>
        )}
        {usable(r) && <Counterfactuals r={r} />}
      </section>
    </>
  )
}

function Results({ r }: { r: Run }) {
  const weights = r.parameters.urgency_weights
  const critical = r.village_coverage.reduce((s, x) => s + (x.urgency === 'critical' ? x.unmet_kits : 0), 0)
  const weighted = r.village_coverage.reduce(
    (s, x) => s + (x.urgency === 'critical' ? 0 : weights[x.urgency] * x.unmet_kits),
    0,
  )
  return (
    <>
      <section className="panel">
        <h3>Village coverage</h3>
        <Grid
          titles={[
            'Village',
            'Urgency',
            'Allocation / demand',
            'Coverage',
            'Unmet',
            'Target',
            'Shortfall',
            'Access',
          ]}
          rows={r.village_coverage.map((v) => [
            v.village_name,
            v.urgency,
            <Meter value={v.allocated_kits} total={v.verified_demand_kits} />,
            pct(v.coverage_ratio),
            <b className={v.unmet_kits ? 'plan-warn' : ''}>{v.unmet_kits}</b>,
            v.reachable ? v.fairness_target_kits : '—',
            v.reachable && usable(r) ? v.fairness_shortfall_kits : '—',
            accessible(v.reachable),
          ])}
          empty="No verified village demand in this run."
        />
        <p>
          Fairness target {pct(r.parameters.fairness_target_ratio)} ·{' '}
          {usable(r)
            ? `${r.fairness_shortfalls.length} reachable villages below target`
            : 'Fairness unavailable'}{' '}
          · Critical coverage {pct(r.critical_village_coverage_ratio)} · Lowest reachable coverage{' '}
          {pct(r.worst_served_village_coverage_ratio)}
        </p>
        <p>
          Unreachable ·{' '}
          {r.unreachable_villages
            .map((v) => `${v.village_name} (${v.verified_demand_kits} kits, ${label(v.reason)})`)
            .join(', ') || 'None'}
        </p>
      </section>
      <section className="panel" id="trips">
        <h3>Stock and fleet</h3>
        <Grid
          titles={['Warehouse', 'Kits assigned / stock', 'Vehicles used / available', 'Kits per vehicle']}
          rows={r.warehouse_allocations.map((w) => [
            w.warehouse_name,
            <Meter value={w.kits_shipped} total={w.inventory_kits} />,
            <Meter value={w.vehicles_used} total={w.vehicles_available} />,
            r.input_snapshot.warehouses.find((x) => x.warehouse_id === w.warehouse_id)?.vehicle_capacity_kits,
          ])}
        />
        <h3>Direct trips · {r.estimated_travel_time_min} min total</h3>
        <Grid
          titles={['From', 'To', 'Trips', 'Kits', 'Min / trip', 'Km / trip']}
          rows={r.vehicle_trips.map((t) => [
            depot(r, t.warehouse_id),
            r.village_coverage.find((v) => v.village_id === t.village_id)?.village_name ?? t.village_id,
            t.trips,
            t.kits,
            t.travel_time_min,
            t.distance_km,
          ])}
          empty="No trips assigned."
        />
      </section>
      <section className="panel">
        <h3>
          Objective · <code>{r.objective_value_exact ?? 'Unavailable'}</code>
        </h3>
        <p>
          OR-Tools CP-SAT minimises these terms in order. Improving fairness cannot take precedence over
          either unmet demand term.
        </p>
        {usable(r) && (
          <Metrics
            items={{
              '01 Critical unmet': critical,
              '02 Weighted noncritical': weighted,
              '03 Fairness gap': gap(r),
              '04 Travel · min': r.estimated_travel_time_min,
            }}
          />
        )}
        <p>
          Weights · {levels.map((k) => k + ' ' + weights[k]).join(' / ')} · Time limit{' '}
          {r.parameters.solver_time_limit_seconds}s
        </p>
        <details>
          <summary>
            Input snapshot v{r.input_snapshot_version} · {r.input_snapshot.data_origin}
          </summary>
          <p>
            Run {r.id} · Event {r.disaster_event_id} · {label(r.trigger)}
          </p>
          {r.parent_run_id && <a href={'/allocation?run=' + r.parent_run_id}>Parent {r.parent_run_id}</a>}
          <pre>{JSON.stringify(r.input_snapshot, null, 2)}</pre>
        </details>
      </section>
    </>
  )
}

// Read when a view mounts, so client-side navigation to ?run= works.
const initialRunParam = () => {
  const run = param('run') || ''
  return /^[\da-f-]{36}$/i.test(run) ? run : ''
}
const runName = (r: Run) =>
  `${short(r.id)} · ${r.mode} ${r.kind} · ${r.solver_status} · ${r.approval_status} · gap ${gap(r)} · ${time(r.created_at)}`

function PlanPicture({ r }: { r: Run }) {
  const map = useApi<Graph>('road-network')
  return (
    <div className="plan-picture">
      <section className="panel">
        <header className="sec-head">
          <h3>Trips on the road network</h3>
          <small>Shortest open path on the run's snapshot</small>
        </header>
        <State q={map} />
        {map.data ? <Atlas network={map.data} run={r} snapshotRoads /> : <Skeleton rows={6} h={22} />}
        <p className="plan-note">
          The API stores each trip, not its path. Paths are redrawn with the model's rule: shortest open path by
          integer minutes on this run's input snapshot. Where two paths tie, one is shown. Road status is drawn as
          recorded in that snapshot{r.mode === 'simulation' ? ', so hypothetical closures appear here only' : ''}.
        </p>
      </section>
      <section className="panel">
        <header className="sec-head">
          <h3>Kit flow</h3>
          <small>{r.vehicle_trips.reduce((n, t) => n + t.trips, 0)} vehicle trips</small>
        </header>
        <Flow run={r} />
      </section>
    </div>
  )
}

function PlanView({ id, refresh }: { id: string; refresh: () => void }) {
  const detail = useApi<Run>('allocation-runs/' + id)
  const [saved, setSaved] = useState<Run>()
  const r = saved ?? detail.data
  if (!r)
    return (
      <>
        <State q={detail} />
        {detail.loading && <Skeleton rows={8} h={22} />}
      </>
    )
  return (
    <>
      <State q={detail} />
      <section className="panel plan-summary">
        <div className="plan-row">
          <span className="tag">{r.input_snapshot.data_origin}</span>
          <span className="tag">{r.mode}</span>
          <span className="tag">{r.approval_status}</span>
          <b className={usable(r) ? 'plan-good' : 'plan-warn'}>
            CP-SAT · {r.solver_status} · {r.solver_runtime_ms} ms
          </b>
          <a href={'/roads?run=' + r.id}>Revise or compare →</a>
        </div>
        {r.live_inputs_changed && (
          <p className="plan-warn">
            Inputs differ from current operations. Generate a new original run to use the latest inputs.
          </p>
        )}
        {!usable(r) && (
          <p role="alert">
            No usable solution. Reported totals below do not represent a feasible allocation.
          </p>
        )}
        <div className="plan-hero">
          {usable(r) ? (
            <Ring
              value={r.total_allocated_kits}
              max={Math.max(1, r.total_verified_demand_kits)}
              size={196}
              stroke={14}
              tone={r.unmet_demand_kits > 0 ? 'warn' : 'signal'}
              label={`${r.total_allocated_kits} of ${r.total_verified_demand_kits} verified kits allocated`}
            >
              <b>{pct(r.total_demand_coverage_ratio)}</b>
              <small>of verified demand</small>
            </Ring>
          ) : (
            <div className="plan-hero-none">No feasible allocation</div>
          )}
          <div className="plan-hero-lead">
            <span>Allocated</span>
            <b>
              <Num value={r.total_allocated_kits} />
            </b>
            <small>
              of {r.total_verified_demand_kits} verified kits · {r.total_available_inventory_kits} in stock
            </small>
          </div>
          <div className="plan-urg" aria-label="Coverage by urgency">
            {(['critical', 'high', 'medium', 'low', 'unknown'] as const)
              .filter((u) => u !== 'unknown' || r.village_coverage.some((v) => v.urgency === u))
              .map((u) => {
              const rows = r.village_coverage.filter((v) => v.urgency === u)
              const dem = rows.reduce((n, v) => n + v.verified_demand_kits, 0)
              const got = rows.reduce((n, v) => n + v.allocated_kits, 0)
              return (
                <div key={u} className={'plan-urg-row u-' + u}>
                  <span>{u}</span>
                  <Seg
                    value={got}
                    max={Math.max(dem, 1)}
                    n={18}
                    tone={u === 'critical' ? 'crit' : u === 'high' ? 'warn' : 'signal'}
                    label={`${u}: ${got} of ${dem} kits allocated`}
                  />
                  <b className="mono">{dem ? got + '/' + dem : '—'}</b>
                </div>
              )
            })}
          </div>
        </div>
        <Metrics
          items={{
            'Verified kits': r.total_verified_demand_kits,
            Stock: r.total_available_inventory_kits,
            Allocated: r.total_allocated_kits,
            Unmet: r.unmet_demand_kits,
            Coverage: pct(r.total_demand_coverage_ratio),
            'Fairness gap': gap(r),
          }}
        />
        <details>
          <summary>Full solver explanation and route IDs</summary>
          <p>{r.explanation}</p>
        </details>
        <small>
          {time(r.created_at)} · Actor label {r.actor_label ?? '—'} · {r.constraint_violations.length}{' '}
          recorded violations
        </small>
        {(r.approved_at || r.rejected_at) && (
          <p>
            {r.approval_status} · {time(r.approved_at || r.rejected_at || '')}
          </p>
        )}
        {r.constraint_violations.map((v, i) => (
          <p className="plan-warn" key={i}>
            {v.code} · {v.message}
          </p>
        ))}
      </section>
      {usable(r) && <PlanPicture r={r} />}
      <nav className="plan-row plan-jump" aria-label="Plan sections">
        <a href="#trips">Transport</a>
        <a href="#certificate">Certificate</a>
        {usable(r) && <a href="#counterfactuals">Counterfactuals</a>}
        <a href="#decision">Decision</a>
      </nav>
      <Results r={r} />
      <Analysis r={r} />
      <Review
        run={r}
        onDecision={(updated) => {
          setSaved(updated)
          refresh()
        }}
      />
    </>
  )
}

export function Allocation() {
  const [offset, setOffset] = useState(0)
  const history = useApi<S['AllocationRunPage']>('allocation-runs?limit=30&offset=' + offset)
  const [selected, select] = useState(initialRunParam)
  const [creating, setCreating] = useState(false)
  const rows = history.data?.data
  const id = selected || rows?.[0]?.id
  return (
    <div className="plan-stack">
      <State q={history} />
      <div className="plan-row">
        {rows && rows.length > 0 && (
          <label className="plan-grow">
            Plan history · fairness gap in kits
            <select value={id} onChange={(e) => select(e.target.value)}>
              {id && !rows.some((x) => x.id === id) && <option value={id}>{id}</option>}
              {rows.map((r) => (
                <option key={r.id} value={r.id}>
                  {runName(r)}
                </option>
              ))}
            </select>
          </label>
        )}
        {history.data && history.data.page.total > 30 && (
          <>
            <button
              disabled={!offset}
              onClick={() => {
                select('')
                setOffset(offset - 30)
              }}
            >
              Newer
            </button>
            <button
              disabled={offset + 30 >= history.data.page.total}
              onClick={() => {
                select('')
                setOffset(offset + 30)
              }}
            >
              Older
            </button>
          </>
        )}
        {!creating && (
          <button className="primary" onClick={() => setCreating(true)}>
            New allocation
          </button>
        )}
      </div>
      {creating && (
        <NewPlan
          onCancel={() => setCreating(false)}
          onCreated={(r) => {
            select(r.id)
            setCreating(false)
            setOffset(0)
            history.refresh()
          }}
        />
      )}
      {!id && rows?.length === 0 && <p>No plan has been generated.</p>}
      {id && <PlanView key={id} id={id} refresh={history.refresh} />}
    </div>
  )
}

function CompareMaps({ base, next, network }: { base: Run; next: Run; network?: Graph }) {
  const [mode, setMode] = useState<'split' | 'overlay'>('split')
  if (!network) return <Skeleton rows={6} h={22} />
  const changed = next.input_snapshot.edges.filter(
    (e) => e.status === 'closed' && base.input_snapshot.edges.find((x) => x.edge_id === e.edge_id)?.status === 'open',
  )
  const reopened = next.input_snapshot.edges.filter(
    (e) => e.status === 'open' && base.input_snapshot.edges.find((x) => x.edge_id === e.edge_id)?.status === 'closed',
  )
  const ids = changed.map((e) => e.edge_id)
  const name = (id: string) => network.nodes.find((n) => n.id === id)?.name.replace(/^Synthetic /, '') ?? '?'
  return (
    <section className="cmp-maps" aria-label="Map comparison">
      <header className="cmp-maps-head">
        <div className="cmp-changes">
          <b>{changed.length}</b> road{changed.length === 1 ? '' : 's'} closed only in the comparison
          {changed.map((e) => (
            <span key={e.edge_id} className="cmp-road">
              {name(e.from_node_id)} ↔ {name(e.to_node_id)}
            </span>
          ))}
          {reopened.length > 0 && (
            <>
              {' '}
              · <b>{reopened.length}</b> reopened
            </>
          )}
        </div>
        <div className="seg" role="group" aria-label="Comparison layout">
          <button aria-pressed={mode === 'split'} onClick={() => setMode('split')}>
            Side by side
          </button>
          <button aria-pressed={mode === 'overlay'} onClick={() => setMode('overlay')}>
            Overlay
          </button>
        </div>
      </header>
      {mode === 'split' ? (
        <div className="cmp-split">
          <Atlas
            network={network}
            run={usable(base) ? base : null}
            snapshotRoads
            sync="compare"
            className="cmp-pane"
            overlay={<span className="cmp-tag before">Before · {short(base.id)}</span>}
            label="Baseline plan on its own road snapshot"
          />
          <Atlas
            network={network}
            run={usable(next) ? next : null}
            snapshotRoads
            sync="compare"
            highlight={ids}
            className="cmp-pane"
            overlay={<span className="cmp-tag after">After · {short(next.id)}</span>}
            label="Comparison plan on its own road snapshot; roads closed only here are highlighted"
          />
        </div>
      ) : (
        <Atlas
          network={network}
          run={usable(next) ? next : null}
          ghost={usable(base) ? base : null}
          snapshotRoads
          highlight={ids}
          label="Baseline trips dotted, comparison trips solid. Roads closed only in the comparison are highlighted."
        />
      )}
      <p className="plan-note">
        Both maps move together. Each plan is drawn on the road statuses recorded in its own input snapshot; the
        network is synthetic and roads are straight segments between recorded coordinates.
      </p>
    </section>
  )
}

function Compare({ base, next }: { base: Run; next: Run }) {
  const response = useApi<S['AllocationComparison']>(
    `allocation-comparisons?baseline_run_id=${base.id}&revised_run_id=${next.id}`,
  )
  const map = useApi<Graph>('road-network')
  const result = response.data
  if (!result) return <State q={response} />
  const { baseline: a, revised: b, deltas: d } = result
  const before = new Map(base.village_coverage.map((v) => [v.village_id, v]))
  const after = new Map(next.village_coverage.map((v) => [v.village_id, v]))
  const ids = Array.from(new Set([...before.keys(), ...after.keys()]))
  return (
    <div>
      {!result.same_demand_snapshot && (
        <p role="alert" className="plan-warn">
          Different demand snapshots. A missing village has no demand row on that side.
        </p>
      )}
      {(!usable(base) || !usable(next)) && (
        <p className="plan-warn">
          At least one run has no usable solution. Do not interpret differences as improvements.
        </p>
      )}
      <CompareMaps base={base} next={next} network={map.data} />
      <div className="cmp">
        <div className="cmp-villages" aria-label="Allocated kits per village, baseline against comparison">
          <div className="cmp-head">
            <span>Village</span>
            <span>Allocated · before → after</span>
            <span>Unmet Δ</span>
          </div>
          {ids.map((id) => {
            const x = before.get(id),
              y = after.get(id)
            const demand = Math.max(x?.verified_demand_kits ?? 0, y?.verified_demand_kits ?? 0, 1)
            const du = (y?.unmet_kits ?? 0) - (x?.unmet_kits ?? 0)
            return (
              <div className={'cmp-row' + (du > 0 ? ' worse' : du < 0 ? ' better' : '')} key={id}>
                <span className="cmp-name">
                  {(x?.village_name ?? y?.village_name ?? '').replace(/^Synthetic /, '')}
                  {y && !y.reachable && <em> no open path</em>}
                </span>
                <span className="cmp-bars">
                  <Bar value={x?.allocated_kits ?? 0} max={demand} tone="info" />
                  <Bar value={y?.allocated_kits ?? 0} max={demand} tone={du > 0 ? 'crit' : 'signal'} />
                  <small className="mono">
                    {x?.allocated_kits ?? '—'} → {y?.allocated_kits ?? '—'} / {demand}
                  </small>
                </span>
                <b className="mono">{du === 0 ? '0' : delta(du)}</b>
              </div>
            )
          })}
          <p className="plan-note">Bars are drawn against each village's verified demand. Upper bar: baseline. Lower bar: comparison.</p>
        </div>
      </div>
      <Grid
        titles={[
          'Measure',
          <a href={'/allocation?run=' + base.id}>Baseline · {short(base.id)} ↗</a>,
          <a href={'/allocation?run=' + next.id}>Comparison · {short(next.id)} ↗</a>,
          'Change',
        ]}
        rows={[
          ['Mode', base.mode, next.mode, null],
          ['Decision', a.approval_status, b.approval_status, null],
          ['Solver', a.solver_status, b.solver_status, null],
          ['Verified kits', base.total_verified_demand_kits, next.total_verified_demand_kits, null],
          ['Allocated', a.total_allocated_kits, b.total_allocated_kits, delta(d.total_allocated_kits)],
          ['Unmet kits', a.unmet_demand_kits, b.unmet_demand_kits, delta(d.unmet_demand_kits)],
          [
            'Critical coverage',
            pct(a.critical_village_coverage_ratio),
            pct(b.critical_village_coverage_ratio),
            null,
          ],
          [
            'Lowest reachable',
            pct(a.worst_served_village_coverage_ratio),
            pct(b.worst_served_village_coverage_ratio),
            null,
          ],
          [
            'Fairness gap',
            usable(base) ? a.fairness_shortfall_kits_total : null,
            usable(next) ? b.fairness_shortfall_kits_total : null,
            null,
          ],
          [
            'Travel · min',
            a.estimated_travel_time_min,
            b.estimated_travel_time_min,
            delta(d.estimated_travel_time_min),
          ],
        ]}
      />
      <h3>Village outcomes</h3>
      <Grid
        titles={[
          'Village',
          'Before · kits',
          'After · kits',
          'Unmet before',
          'Unmet after',
          'Access before',
          'Access after',
        ]}
        rows={ids.map((id) => {
          const x = before.get(id),
            y = after.get(id)
          return [
            x?.village_name ?? y?.village_name,
            x?.allocated_kits,
            y?.allocated_kits,
            x?.unmet_kits,
            y?.unmet_kits,
            x && accessible(x.reachable),
            y && accessible(y.reachable),
          ]
        })}
      />
      <h3>Route changes</h3>
      <Grid
        titles={['Warehouse', 'Village', 'Kits before', 'Kits after', 'Min before', 'Min after']}
        rows={result.route_deltas.map((x) => [
          depot(next, x.warehouse_id),
          x.village_name,
          x.baseline_kits,
          x.revised_kits,
          x.baseline_travel_time_min,
          x.revised_travel_time_min,
        ])}
        empty="No route changes recorded."
      />
    </div>
  )
}

type RoadFormProps = { graph: Graph; warehouses: Warehouse[]; onSaved: (change: Change) => void }
function RoadForm({ graph, warehouses, onSaved }: RoadFormProps) {
  const [edge, setEdge] = useState('')
  const [kind, setKind] = useState('road-closures')
  const [mode, setMode] = useState<S['DisruptionMode']>('simulation')
  const [warehouse, setWarehouse] = useState('')
  const chosen = graph.edges.find((x) => x.id === edge) ?? (edge ? undefined : graph.edges[0])
  const stock = warehouses.find((x) => x.id === warehouse) ?? (warehouse ? undefined : warehouses[0])
  const reducing = kind === 'inventory-simulations'
  const closing = kind === 'road-closures'
  const operational = mode === 'operational' && !reducing
  const blocked = reducing
    ? !stock?.inventory_kits
    : !chosen || (operational && chosen.status !== (closing ? 'open' : 'closed'))
  const action = useAction()
  function save(e: FormEvent<HTMLFormElement>) {
    const read = data(e)
    const shared = { actor_label: read('actor'), note: read('note') || undefined }
    if (blocked) return
    if (
      operational &&
      chosen &&
      !confirm(
        `${closing ? 'Close' : 'Reopen'} ${edgeName(graph, chosen.id)} on the operational map? This changes routing for future runs.`,
      )
    )
      return
    action.execute(async () => {
      const payload = reducing
        ? ({
            ...shared,
            warehouse_id: stock!.id,
            resulting_inventory_kits: +read('kits'),
          } satisfies S['InventorySimulationRequest'])
        : ({ ...shared, mode, road_edge_id: chosen!.id } satisfies S['RoadDisruptionRequest'])
      const saved = await api<Change>('disruptions/' + kind, 'POST', payload)
      onSaved(saved)
      setMode('simulation')
      return `${label(saved.kind)} · ${short(saved.id)} · ${saved.status}. Selected for revision below.`
    })
  }
  return (
    <div className="plan-split">
      <div>
        <Network
          network={graph}
          selected={reducing ? undefined : chosen?.id}
          onSelect={(id) => {
            setEdge(id)
            if (reducing) setKind('road-closures')
          }}
        />
        <p>
          Operational roads only. Select an edge here or use the form. A hypothetical change never alters this
          map.
        </p>
      </div>
      <form onSubmit={save} className="panel">
        <h3>Record disruption</h3>
        <fieldset className="plan-stack" disabled={action.busy}>
          <label>
            Change
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value)
                setMode('simulation')
              }}
            >
              <option value="road-closures">Road closure</option>
              <option value="road-reopens">Road reopening</option>
              <option value="inventory-simulations">Inventory reduction</option>
            </select>
          </label>
          {reducing ? (
            <>
              <label>
                Warehouse
                <select required value={stock?.id ?? ''} onChange={(e) => setWarehouse(e.target.value)}>
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} · {w.inventory_kits} kits
                    </option>
                  ))}
                </select>
              </label>
              {stock?.inventory_kits ? (
                <Quantity title="Remaining kits" name="kits" max={stock.inventory_kits - 1} />
              ) : (
                <p>No stock available here.</p>
              )}
            </>
          ) : (
            <>
              <label>
                Road
                <select required value={chosen?.id ?? ''} onChange={(e) => setEdge(e.target.value)}>
                  {graph.edges.map((x) => (
                    <option value={x.id} key={x.id}>
                      {edgeName(graph, x.id)} · {x.status}
                    </option>
                  ))}
                </select>
              </label>
              {chosen ? (
                <small>
                  {chosen.distance_km} km · {chosen.travel_time_min} min · {chosen.status}
                </small>
              ) : (
                <p>No road selected.</p>
              )}
              <label>
                Mode
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value === 'operational' ? 'operational' : 'simulation')}
                >
                  <option value="simulation">Simulation</option>
                  <option value="operational">Operational</option>
                </select>
              </label>
            </>
          )}
          {operational ? (
            <p className="plan-warn">
              Changes the operational map immediately. Existing plans stay unchanged.
              {blocked && ' The selected road cannot accept this change.'}
            </p>
          ) : (
            <p>Saves a hypothetical change. Operational stock and roads stay unchanged.</p>
          )}
          <Actor />
          <label>
            Note (optional)
            <input name="note" />
          </label>
          <button className={operational ? '' : 'primary'} disabled={blocked}>
            {operational ? 'Apply operational change' : 'Save simulation'}
          </button>
        </fieldset>
        {action.feedback}
      </form>
    </div>
  )
}

export function Roads() {
  const map = useApi<Graph>('road-network', true)
  const stock = useApi<S['WarehousePage']>('warehouses?limit=200', true)
  const changes = useApi<S['DisruptionPage']>('disruptions?limit=200', true)
  const runs = useApi<S['AllocationRunPage']>('allocation-runs?limit=100')
  const [baseId, setBase] = useState(initialRunParam)
  const older = useApi<Run>(
    baseId && runs.data && !runs.data.data.some((r) => r.id === baseId) ? 'allocation-runs/' + baseId : null,
  )
  const [nextId, setNext] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const action = useAction()
  const graph = map.data
  const all = [...(runs.data?.data ?? []), ...(older.data ? [older.data] : [])]
  const base = baseId ? all.find((r) => r.id === baseId) : all[0]
  const next = all.find((r) => r.id === nextId)
  const list = changes.data?.data ?? []
  const chosen = list.filter((x) => selected.includes(x.id))
  const enabled =
    !!base &&
    selected.length > 0 &&
    chosen.length === selected.length &&
    chosen.every((x) => x.status !== 'superseded')
  const simulation = base?.mode === 'simulation' || chosen.some((x) => x.mode === 'simulation')
  const target = (x: Change) =>
    x.road_edge_id && graph
      ? edgeName(graph, x.road_edge_id)
      : x.warehouse_id
        ? (stock.data?.data.find((w) => w.id === x.warehouse_id)?.name ?? short(x.warehouse_id)) +
          ' → ' +
          x.resulting_inventory_kits +
          ' kits'
        : x.road_edge_id
  function revise(e: FormEvent<HTMLFormElement>) {
    const read = data(e)
    if (!enabled || !base) return
    action.execute(async () => {
      const result = await api<Run>(`allocation-runs/${base.id}/revisions`, 'POST', {
        disruption_ids: selected,
        actor_label: read('actor'),
      } satisfies S['RevisionRequest'])
      setBase(base.id)
      setNext(result.id)
      runs.refresh()
      return `Created ${result.mode} revision ${short(result.id)} · ${result.solver_status} · fairness gap ${gap(result)} kits. See comparison below.`
    })
  }
  return (
    <div className="plan-stack">
      <State q={map} />
      <State q={stock} />
      {map.loading && <Skeleton rows={9} h={60} />}
      {graph && (
        <RoadForm
          graph={graph}
          warehouses={stock.data?.data ?? []}
          onSaved={(x) => {
            changes.refresh()
            if (x.mode === 'operational') map.refresh()
            setSelected((prev) => [...prev, x.id])
          }}
        />
      )}
      <section className="panel">
        <h3>Revise a snapshot</h3>
        <p>
          Select recorded changes in the order they should apply. A revision copies its parent’s verified
          demand and solver settings. The parent and operational inventory stay unchanged.
        </p>
        <State q={runs} />
        <State q={older} />
        <State q={changes} />
        <label>
          Baseline plan
          <select
            value={base?.id ?? ''}
            disabled={action.busy}
            onChange={(e) => {
              setBase(e.target.value)
              setNext('')
            }}
          >
            {!base && <option value="">Select a baseline</option>}
            {all.map((r) => (
              <option key={r.id} value={r.id}>
                {runName(r)}
              </option>
            ))}
          </select>
        </label>
        {runs.data && all.length === 0 && (
          <p>
            First <a href="/allocation">generate a plan</a>.
          </p>
        )}
        {runs.data && runs.data.page.total > all.length && (
          <p>
            Showing the latest {runs.data.data.length} plans
            {older.data ? ' and the linked baseline' : ''}.
          </p>
        )}
        {changes.data && changes.data.page.total > list.length && (
          <p>Showing the latest {list.length} disruptions.</p>
        )}
        {changes.data && (
          <Grid
            titles={['Apply', 'Change', 'Target', 'Mode', 'Status', 'Recorded', 'Actor', 'Note']}
            rows={list.map((x) => [
              <label className="plan-check">
                <input
                  type="checkbox"
                  aria-label={`Select ${label(x.kind)} ${short(x.id)}`}
                  checked={selected.includes(x.id)}
                  disabled={action.busy || (x.status === 'superseded' && !selected.includes(x.id))}
                  onChange={(e) =>
                    setSelected(e.target.checked ? [...selected, x.id] : selected.filter((id) => id !== x.id))
                  }
                />
                {selected.includes(x.id) ? selected.indexOf(x.id) + 1 : ''}
              </label>,
              label(x.kind),
              target(x),
              x.mode,
              x.status,
              time(x.created_at),
              x.actor_label,
              x.note,
            ])}
            empty="No disruptions recorded. Save a change above to start a revision."
          />
        )}
        {selected.length > 0 && !enabled && (
          <p className="plan-warn">
            A selected change is superseded or unavailable, or the baseline is missing. Clear the selection
            and choose a baseline and current changes.
          </p>
        )}
        <form onSubmit={revise}>
          <p>
            {selected.length} selected {enabled && `· ${simulation ? 'Simulation' : 'Operational'} revision`}
          </p>
          <fieldset className="plan-form" disabled={action.busy}>
            <Actor />
            <button className="primary" disabled={!enabled}>
              Create revision
            </button>
            <button type="button" onClick={() => setSelected([])}>
              Clear selection
            </button>
          </fieldset>
        </form>
        {action.feedback}
        {next && <a href="#compare">View comparison ↓</a>}
      </section>
      <section className="panel" id="compare">
        <h3>Compare with {base ? short(base.id) : 'baseline'}</h3>
        <label>
          Comparison plan
          <select value={nextId} onChange={(e) => setNext(e.target.value)}>
            <option value="">Select another plan</option>
            {all
              .filter((x) => x.id !== base?.id)
              .map((r) => (
                <option key={r.id} value={r.id}>
                  {runName(r)}
                </option>
              ))}
          </select>
        </label>
        {base && next && base.id !== next.id && <Compare base={base} next={next} />}
      </section>
    </div>
  )
}
