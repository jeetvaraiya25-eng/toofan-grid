import { useState, useRef, type FormEvent, type ReactNode } from 'react'
import {
  ArrowUpRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  FileWarning,
  GitMerge,
  MessageSquareText,
  PhoneOff,
  Route as RouteIcon,
  ScrollText,
  ShieldAlert,
  TriangleAlert,
  Truck,
  Warehouse as WarehouseIcon,
  RadioTower,
  BrainCircuit,
  Calculator,
  Database,
  CalendarDays,
} from 'lucide-react'
import { useApi, type S, State, api } from './api'
import { Atlas, type Pick as MapPick } from './console/Atlas'
import { Bar, Capsules, HeadExtra, Num, Seg, Skeleton, useSummary } from './console/ui'
import { param, setParams } from './console/router'
import './ops.css'

type Village = S['VillageSummary']
type ReportRow = S['ExtractedReport']
const human = (s: string) => s.replaceAll('_', ' ')
const routeParam = param
const date = (v: string | null) =>
  v
    ? new Date(v).toLocaleString('en-GB', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }) + ' IST'
    : 'No time recorded'
const urgent = ['unknown', 'low', 'medium', 'high', 'critical'] as const
function Badge({ value, kind }: { value: string; kind?: string }) {
  return (
    <span className="tag ops-status" data-value={value} data-kind={kind}>
      {human(value)}
    </span>
  )
}
function Empty({ children }: { children: ReactNode }) {
  return <p className="ops-empty">{children}</p>
}
function Pager({ page, set }: { page: S['PageMeta']; set: (offset: number) => void }) {
  if (!page.offset && page.total <= page.limit) return null
  return (
    <div className="ops-row">
      <button disabled={!page.offset} onClick={() => set(Math.max(0, page.offset - page.limit))}>
        Previous
      </button>
      {page.total ? Math.min(page.offset + 1, page.total) : 0}–{Math.min(page.offset + page.limit, page.total)} of{' '}
      {page.total}
      <button disabled={page.offset + page.limit >= page.total} onClick={() => set(page.offset + page.limit)}>
        Next
      </button>
    </div>
  )
}
function VillageLink({ v }: { v: Pick<Village, 'id' | 'name'> }) {
  return (
    <a className="ops-link" href={'/villages?id=' + v.id}>
      {v.name} <ArrowUpRight size={14} />
    </a>
  )
}
function Table({ headers, children }: { headers: string[]; children: ReactNode }) {
  return (
    <div className="ops-table" tabIndex={0}>
      <table>
        <thead>
          <tr>
            {headers.map((h) => (
              <th scope="col" key={h}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

// Local equirectangular projection. Greedy label placement avoids covering adjacent nodes.
type NetworkProps = {
  network: S['RoadNetwork']
  selected?: string
  onSelect?: (id: string) => void
  onWarehouse?: (id: string) => void
  villages?: Village[]
  run?: S['AllocationRun'] | null
  ghost?: S['AllocationRun'] | null
}
/** The shared map. Kept under its earlier name so planning pages keep their integration. */
export function Network({ network, selected, onSelect, onWarehouse, villages, run, ghost }: NetworkProps) {
  return (
    <Atlas
      network={network}
      villages={villages}
      selected={selected}
      run={run}
      ghost={ghost}
      inspector
      tables
      onPick={(p: MapPick) => {
        if (p.kind === 'edge') onSelect?.(p.id)
        else if (p.node.warehouse_id) onWarehouse?.(p.node.warehouse_id)
      }}
    />
  )
}
function Stats({ items }: { items: [string, ReactNode][] }) {
  return (
    <div className="ops-stats">
      {items.map(([label, x]) => (
        <div key={label}>
          <span>{label}</span>
          <strong>{typeof x === 'number' ? <Num value={x} /> : x}</strong>
        </div>
      ))}
    </div>
  )
}
function PlanCard({ run, id }: { run: S['AllocationRun']; id?: string }) {
  const row = run.village_coverage.find((v) => v.village_id === id)
  const feasible = ['optimal', 'feasible'].includes(run.solver_status)
  const critical = run.village_coverage.reduce((s, v) => s + (v.urgency === 'critical' ? v.unmet_kits : 0), 0)
  const allocated = row?.allocated_kits ?? run.total_allocated_kits
  const demand = row?.verified_demand_kits ?? run.total_verified_demand_kits
  return (
    <div className="ops-plan">
      <div className="ops-row">
        <a className="ops-link mono" href={'/allocation?run=' + run.id}>
          Plan {run.id.slice(-8)} ↗
        </a>
        <Badge value={run.mode} />
        <Badge value={run.approval_status} />
        <Badge value={run.solver_status} />
      </div>
      {run.live_inputs_changed && <p className="ops-alert">Inputs changed since this solve.</p>}
      {!feasible ? (
        <p>No feasible allocation available.</p>
      ) : id && !row ? (
        <p>Village absent from coverage.</p>
      ) : (
        <>
          <div className="plan-gauge">
            <div>
              <b>
                <Num value={allocated} />
              </b>
              <span>/ {demand} kits allocated</span>
            </div>
            <Bar value={allocated} max={demand} label={allocated + ' of ' + demand + ' kits allocated'} />
          </div>
          <Stats
            items={[
              ['Unmet kits', row?.unmet_kits ?? run.unmet_demand_kits],
              ...(!id ? ([['Critical unmet', critical]] as [string, ReactNode][]) : []),
              [
                'Fairness gap · kits',
                row?.fairness_shortfall_kits ??
                  run.village_coverage.reduce((sum, v) => sum + v.fairness_shortfall_kits, 0),
              ],
              ...(!id ? ([['Solve', run.solver_runtime_ms + ' ms']] as [string, ReactNode][]) : []),
            ]}
          />
        </>
      )}
      <small>Snapshot · {date(run.created_at)}. Approval does not dispatch vehicles.</small>
    </div>
  )
}
const family = (t: string) =>
  t.startsWith('message')
    ? 'msg'
    : t.startsWith('extraction')
      ? 'ext'
      : t.startsWith('report') || t.startsWith('duplicate')
        ? 'rev'
        : t.startsWith('road')
          ? 'road'
          : t.startsWith('allocation')
            ? 'plan'
            : 'res'
const familyIcon = {
  msg: MessageSquareText,
  ext: ScrollText,
  rev: CircleCheck,
  road: RouteIcon,
  plan: Truck,
  res: WarehouseIcon,
}
const dayOf = (v: string) =>
  new Date(v).toLocaleDateString('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })
const clock = (v: string) =>
  new Date(v).toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
const UUID = /([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi
/** Shows the first 8 hex digits of each UUID; the full ID stays in the tooltip and accessible name. */
function ShortIds({ text }: { text: string }) {
  const out: ReactNode[] = []
  let at = 0
  for (const m of text.matchAll(UUID)) {
    out.push(text.slice(at, m.index))
    out.push(
      <abbr key={m.index} className="uid mono" title={m[0]} aria-label={m[0]}>
        {m[1]}…
      </abbr>,
    )
    at = m.index + m[0].length
  }
  out.push(text.slice(at))
  return <>{out}</>
}
function EventRows({ rows, compact = false }: { rows: S['AuditEvent'][]; compact?: boolean }) {
  if (!rows.length) return <Empty>No events match this view.</Empty>
  let last = ''
  return (
    <ol className={'ops-events' + (compact ? ' compact' : '')}>
      {rows.map((a) => {
        const day = dayOf(a.created_at)
        const head = !compact && day !== last
        last = day
        const f = family(a.event_type)
        const Icon = familyIcon[f]
        return (
          <li
            key={a.id}
            className={
              'ev-' +
              f +
              (a.event_type.endsWith('rejected') ||
              a.event_type === 'road_closed' ||
              a.event_type === 'extraction_failed'
                ? ' neg'
                : '')
            }
          >
            {head && (
              <div className="ev-day" role="heading" aria-level={3}>
                <CalendarDays size={13} aria-hidden />
                <span>{day}</span>
                <small>IST</small>
              </div>
            )}
            <div className="ev-row">
              <span className="ev-dot" aria-hidden>
                <Icon size={13} />
              </span>
              <div className="ev-body">
                <div className="ev-title">
                  <strong>{human(a.event_type)}</strong>
                  <time className="mono" dateTime={a.created_at} title={date(a.created_at)}>
                    {compact ? date(a.created_at).replace(/ \d{4},/, ',') : clock(a.created_at)}
                  </time>
                </div>
                <p>
                  <ShortIds text={a.summary} />
                </p>
                <small>
                  Actor label · {a.actor_label}
                  {!compact && (
                    <>
                      {' · '}
                      {human(a.entity_type)} <span className="mono">{a.entity_id.slice(-8)}</span>
                    </>
                  )}
                </small>
                {a.allocation_run_id && (
                  <a
                    className="ops-link mono"
                    href={'/allocation?run=' + a.allocation_run_id}
                    title={'Allocation run ' + a.allocation_run_id}
                  >
                    Plan {a.allocation_run_id.slice(-8)} ↗
                  </a>
                )}
              </div>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

export function Overview() {
  const summary = useSummary()
  const d = summary.data
  return (
    <div className="ops">
      <State q={summary} />
      {!d && summary.loading && <Skeleton rows={8} h={22} />}
      {d &&
        (d.disaster_event ? (
          <Active key={d.disaster_event.id} d={d} />
        ) : (
          <Empty>No active event. Dashboard measures are unavailable.</Empty>
        ))}
    </div>
  )
}

type Attention = {
  key: string
  tone: 'crit' | 'warn' | 'info'
  n: number | null
  label: string
  note: string
  href: string
  icon: typeof CircleAlert
}
function Active({ d }: { d: S['DashboardSummary'] }) {
  const graph = useApi<S['RoadNetwork']>('road-network', true)
  const waiting = useApi<S['VerificationQueue']>('verification-queue?limit=1', true)
  const facilities = useApi<S['DashboardResources']>('dashboard/resources', true)
  const depots = useApi<S['WarehousePage']>('warehouses?limit=200', true)
  const places = useApi<S['VillagePage']>('villages?limit=200', true)
  const stats = useApi<S['VillageStatistics']>('dashboard/village-statistics', true)
  const activity = useApi<S['AuditPage']>('dashboard/activity?limit=6', true)
  const integrations = useApi<S['IntegrationList']>('integrations')
  const latest = useApi<S['AllocationRunPage']>('allocation-runs?limit=1', true)
  const approved = useApi<S['AllocationRun']>(
    d.latest_allocation_run_id && d.latest_allocation_run_id !== latest.data?.data[0]?.id
      ? 'allocation-runs/' + d.latest_allocation_run_id
      : null,
    true,
  )
  const [pick, setPick] = useState<string | null>(null)
  const run = latest.data?.data[0]
  const villages = places.data?.data
  const closed = graph.data?.edges.filter((e) => e.status === 'closed') ?? []
  const cutOff = villages?.filter((v) => !v.reachable && v.verified_kit_demand > 0) ?? []
  const movable = depots.data?.data.reduce(
    (n, w) => n + Math.min(w.inventory_kits, w.vehicle_count * w.vehicle_capacity_kits),
    0,
  )
  const fleet = facilities.data?.vehicle_capacity_kits_total
  const items: Attention[] = [
    {
      key: 'review',
      tone: 'warn',
      n: d.reports_needs_review,
      label: 'Reports awaiting human review',
      note: 'Only verified reports become demand',
      href: '/verification',
      icon: CircleDashed,
    },
    {
      key: 'failed',
      tone: 'crit',
      n: d.reports_extraction_failed,
      label: 'Failed extractions',
      note: 'Read the SMS and enter fields manually',
      href: '/verification?status=extraction_failed',
      icon: FileWarning,
    },
    {
      key: 'dup',
      tone: 'warn',
      n: d.duplicate_candidates_open,
      label: 'Possible duplicates',
      note: 'Equal quantities alone do not establish a match',
      href: '/verification?tab=duplicates',
      icon: GitMerge,
    },
    {
      key: 'contact',
      tone: 'warn',
      n: waiting.data?.page.total ?? null,
      label: 'Villages to contact · incl. stale',
      note: 'Silence calls for a contact check. It adds no demand.',
      href: '/verification?tab=contacts',
      icon: PhoneOff,
    },
    {
      key: 'roads',
      tone: 'crit',
      n: graph.data ? closed.length : null,
      label: 'Closed roads',
      note: 'Closed roads are removed from routing',
      href: '/roads',
      icon: RouteIcon,
    },
    {
      key: 'cut',
      tone: 'crit',
      n: villages ? cutOff.length : null,
      label: 'Villages with demand and no open path',
      note: cutOff.map((v) => v.name.replace(/^Synthetic /, '')).join(', ') || 'Every village with demand has a path',
      href: '/villages',
      icon: ShieldAlert,
    },
  ]
  if (latest.data && !run)
    items.push({
      key: 'norun',
      tone: 'info',
      n: null,
      label: 'No allocation run yet',
      note: 'Generate a recommendation from verified demand',
      href: '/allocation',
      icon: Truck,
    })
  if (run?.approval_status === 'proposed' && run.mode === 'operational')
    items.push({
      key: 'decide',
      tone: 'info',
      n: 1,
      label: 'Recommendation awaiting decision',
      note: 'Approval adopts a plan. It does not dispatch.',
      href: '/allocation?run=' + run.id + '#decision',
      icon: Truck,
    })
  if (run?.live_inputs_changed)
    items.push({
      key: 'stale',
      tone: 'warn',
      n: null,
      label: 'Inputs changed since latest solve',
      note: 'Generate a new run to use current inputs',
      href: '/allocation',
      icon: TriangleAlert,
    })
  const rank = { crit: 0, warn: 1, info: 2 }
  const open = items.filter((i) => i.n === null || i.n > 0).sort((a, b) => rank[a.tone] - rank[b.tone])
  const clear = items.filter((i) => i.n === 0)
  const picked = graph.data?.nodes.find((n) => n.id === pick)
  const pv = villages?.find((v) => v.id === picked?.village_id)
  const pw = depots.data?.data.find((w) => w.id === picked?.warehouse_id)
  const pc = run?.village_coverage.find((v) => v.village_id === picked?.village_id)
  const scale = Math.max(d.verified_kit_demand, d.available_kits, fleet ?? 0, 1)
  const okRun = run && ['optimal', 'feasible'].includes(run.solver_status) ? run : null
  const critical = okRun?.village_coverage.reduce((n, v) => n + (v.urgency === 'critical' ? v.unmet_kits : 0), 0)
  const fairness = okRun?.village_coverage.reduce((n, v) => n + v.fairness_shortfall_kits, 0)
  const needy = (villages ?? [])
    .filter((v) => v.verified_kit_demand > 0 || v.reported_kit_demand > 0)
    .sort((x, y) => y.verified_kit_demand - x.verified_kit_demand)
  const biggest = needy[0]
  return (
    <div className="ov">
      {stats.data && (
        <HeadExtra>
          <span className="oh-metric">
            <b>
              {stats.data.verified_need_village_count}/{stats.data.village_count}
            </b>{' '}
            villages with verified needs
          </span>
        </HeadExtra>
      )}
      <State q={facilities} />
      <div className="ov-grid">
        <section className="ov-demand metal spot" aria-label="Demand and supply">
          <div className="card-h">
            <h2>Verified demand</h2>
            <a className="orb sm" href="/villages" aria-label="Open villages">
              ↗
            </a>
          </div>
          <div className="hero-num">
            <Num value={d.verified_kit_demand} />
            <small>kits</small>
          </div>
          <p className="muted">Relief kits requested in reports a person has verified.</p>
          <div className="demand-key" aria-hidden>
            <i /> Verified demand ({d.verified_kit_demand} kits) — the line on each bar
          </div>
          <div className="seg-rows">
            {(
              [
                [
                  'Stock',
                  d.available_kits,
                  'signal',
                  'Kits held across ' + (facilities.data?.warehouse_count ?? '—') + ' warehouses',
                ],
                [
                  'Fleet capacity',
                  fleet,
                  'info',
                  'Kits ' + d.available_vehicles + ' vehicles can carry in one trip each',
                ],
                [
                  'Ready to move',
                  movable,
                  'warn',
                  'Kits that can leave now: at each warehouse, the smaller of its stock and its fleet capacity',
                ],
              ] as const
            ).map(([label, v, tone, note]) => (
              <div className="seg-row" key={label}>
                <div className="seg-row-h">
                  <span>{label}</span>
                  <b>
                    <Num value={v ?? null} />
                  </b>
                </div>
                <Seg
                  value={v ?? 0}
                  max={scale}
                  tone={tone}
                  mark={d.verified_kit_demand}
                  markLabel={'Verified demand · ' + d.verified_kit_demand + ' kits'}
                  label={`${label}: ${v ?? 'unknown'} kits; verified demand ${d.verified_kit_demand}`}
                />
                <small>{note}</small>
              </div>
            ))}
          </div>
          <div className="ov-msgs">
            <span>Messages received</span>
            <b>
              <Num value={d.messages_received} />
            </b>
          </div>
        </section>

        <section className="ov-map" aria-label="Operational map">
          <State q={graph} />
          <State q={places} />
          {graph.data ? (
            <Atlas
              className="fill"
              network={graph.data}
              villages={villages}
              run={okRun}
              selected={pick}
              onPick={(p) => setPick(p.kind === 'node' ? p.id : null)}
              onClear={() => setPick(null)}
              popup={
                picked && (
                  <div className="cc-pick">
                    <div className="mp-kind">
                      {picked.kind === 'warehouse'
                        ? 'Warehouse'
                        : picked.kind === 'junction'
                          ? 'Road junction'
                          : 'Village'}{' '}
                      · synthetic
                    </div>
                    <b className="mp-title">{picked.name.replace(/^Synthetic /, '')}</b>
                    {pv && (
                      <>
                        <div className="ops-row">
                          <Badge value={pv.contact_status} />
                          <Badge value={pv.reachable ? 'reachable' : 'unreachable'} />
                        </div>
                        <dl className="pick-dl">
                          <dt>Verified demand</dt>
                          <dd>{pv.verified_kit_demand} kits</dd>
                          <dt>Reported</dt>
                          <dd>{pv.reported_kit_demand} kits</dd>
                          {pc && (
                            <>
                              <dt>Planned allocation</dt>
                              <dd>
                                {pc.allocated_kits} kits <small>plan, not delivered</small>
                              </dd>
                              <dt>Unmet in plan</dt>
                              <dd className={pc.unmet_kits ? 'warn' : ''}>{pc.unmet_kits} kits</dd>
                            </>
                          )}
                          <dt>Other needs</dt>
                          <dd>{pv.open_need_categories.join(', ') || 'None listed'}</dd>
                        </dl>
                        {pv.contact_status === 'verification_required' && (
                          <p>No verified contact. Silence adds no demand.</p>
                        )}
                        <a className="ops-link" href={'/villages?id=' + pv.id}>
                          Village record ↗
                        </a>
                      </>
                    )}
                    {pw && (
                      <dl className="pick-dl">
                        <dt>Stock</dt>
                        <dd>{pw.inventory_kits} kits</dd>
                        <dt>Fleet</dt>
                        <dd>
                          {pw.vehicle_count} × {pw.vehicle_capacity_kits} kits
                        </dd>
                        <dt>Can leave</dt>
                        <dd>≤ {Math.min(pw.inventory_kits, pw.vehicle_count * pw.vehicle_capacity_kits)} kits</dd>
                      </dl>
                    )}
                    {!pv && !pw && <p>Road junction. Routing passes through it.</p>}
                  </div>
                )
              }
            />
          ) : (
            <Skeleton rows={10} h={24} />
          )}
        </section>

        <aside className="ov-attn metal" aria-label="Needs attention">
          <div className="card-h">
            <h2>Needs attention</h2>
            <span className="count-chip">{open.length}</span>
          </div>
          <ul className="attn">
            {open.map((i) => (
              <li key={i.key} className={'attn-item ' + i.tone}>
                <a href={i.href}>
                  <span className="attn-ico">
                    <i.icon size={16} />
                  </span>
                  <span className="attn-text">
                    <b>{i.label}</b>
                    <small>{i.note}</small>
                  </span>
                  {i.n !== null && (
                    <strong>
                      <Num value={i.n} />
                    </strong>
                  )}
                </a>
              </li>
            ))}
          </ul>
          {clear.length > 0 && (
            <div className="attn-clear">
              <CircleCheck size={14} /> Clear: {clear.map((i) => i.label.toLowerCase()).join(' · ')}
            </div>
          )}
          <State q={waiting} />
        </aside>

        <section className={'ov-solve' + (okRun ? ' lit' : ' metal')} aria-label="Latest solve">
          <div className="card-h">
            <h2>Latest solve</h2>
            <a
              className="orb sm"
              href={run ? '/allocation?run=' + run.id : '/allocation'}
              aria-label="Open allocation workspace"
            >
              ↗
            </a>
          </div>
          <State q={latest} />
          {latest.data && !run && <Empty>No allocation runs yet.</Empty>}
          {run && (
            <>
              <div className="ops-row">
                <a className="ops-link mono" href={'/allocation?run=' + run.id}>
                  Plan {run.id.slice(-8)}
                </a>
                <Badge value={run.mode} />
                <Badge value={run.approval_status} />
                <Badge value={run.solver_status} />
              </div>
              {okRun ? (
                <>
                  <div className="solve-big">
                    <b>
                      <Num value={okRun.total_allocated_kits} />
                    </b>
                    <span>of {okRun.total_verified_demand_kits} verified kits allocated</span>
                  </div>
                  <Seg
                    value={okRun.total_allocated_kits}
                    max={okRun.total_verified_demand_kits}
                    n={20}
                    tone="mute"
                    label={okRun.total_allocated_kits + ' of ' + okRun.total_verified_demand_kits + ' kits allocated'}
                  />
                  <dl className="solve-dl">
                    <div>
                      <dt>Unmet</dt>
                      <dd>{okRun.unmet_demand_kits}</dd>
                    </div>
                    <div>
                      <dt>Critical unmet</dt>
                      <dd>{critical}</dd>
                    </div>
                    <div>
                      <dt>Fairness gap</dt>
                      <dd>{fairness}</dd>
                    </div>
                    <div>
                      <dt>Solve</dt>
                      <dd>{okRun.solver_runtime_ms} ms</dd>
                    </div>
                  </dl>
                </>
              ) : (
                <p>No feasible allocation available.</p>
              )}
              {run.live_inputs_changed && <p className="ops-alert">Inputs changed since this solve.</p>}
              <small className="solve-note">
                Snapshot · {date(run.created_at)}. Approval does not dispatch vehicles.
              </small>
            </>
          )}
          {!d.latest_allocation_run_id ? (
            <p className="solve-note">No approved operational plan.</p>
          ) : (
            d.latest_allocation_run_id !== run?.id && (
              <div className="solve-approved">
                <State q={approved} />
                {approved.data && (
                  <a href={'/allocation?run=' + approved.data.id}>
                    Last approved operational plan · <span className="mono">{approved.data.id.slice(-8)}</span> ·{' '}
                    {approved.data.total_allocated_kits}/{approved.data.total_verified_demand_kits} kits
                  </a>
                )}
              </div>
            )
          )}
        </section>

        <section className="ov-activity metal" aria-label="Recent decisions and activity">
          <div className="card-h">
            <h2>Recent activity</h2>
            <span className="muted">
              {activity.data ? activity.data.data.length + ' latest recorded events, oldest first' : ''}
            </span>
            <a className="ops-link" href="/audit">
              Audit trail ↗
            </a>
          </div>
          <State q={activity} />
          {activity.data && !activity.data.data.length && <Empty>No events match this view.</Empty>}
          {activity.data && activity.data.data.length > 0 && (
            <ol className="tline" style={{ ['--n' as string]: activity.data.data.length }}>
              {activity.data.data
                .slice()
                .reverse()
                .map((a, i) => {
                  const f = family(a.event_type)
                  const Icon = familyIcon[f]
                  return (
                    <li key={a.id} className={'tl-' + f + (i % 2 ? ' low' : '')}>
                      <time className="tl-t" dateTime={a.created_at} title={date(a.created_at)}>
                        {clock(a.created_at).slice(0, 5)}
                      </time>
                      <a
                        className="tl-pill"
                        href={a.allocation_run_id ? '/allocation?run=' + a.allocation_run_id : '/audit'}
                      >
                        <Icon size={15} aria-hidden />
                        <span className="tl-x">
                          <b>{human(a.event_type)}</b>
                          <small>{a.summary}</small>
                        </span>
                        <span className="tl-tag">{a.actor_label}</span>
                      </a>
                    </li>
                  )
                })}
            </ol>
          )}
        </section>

        <section className="ov-villages metal" aria-label="Demand by village">
          <div className="card-h vil-h">
            <h2>Demand by village</h2>
            {biggest && biggest.verified_kit_demand > 0 && (
              <span className="peak-pill" title="Largest verified need">
                Largest · {biggest.name.replace(/^Synthetic /, '')} <b>{biggest.verified_kit_demand}</b>
              </span>
            )}
          </div>
          <div className="vil-key">
            <span>
              <i className="k-total" /> Verified kits · unfilled part is unmet
            </span>
            {okRun && (
              <span>
                <i className="k-plan" /> Planned in latest feasible run
              </span>
            )}
            {okRun && (
              <span>
                <i className="k-unmet" /> Partly planned
              </span>
            )}
            <span>
              <i className="k-none" /> No verified report (not zero need)
            </span>
          </div>
          <State q={places} />
          {villages && (
            <Capsules
              height={190}
              items={(villages ?? [])
                .slice()
                .sort((x, y) => x.name.localeCompare(y.name))
                .map((v) => {
                  const cov = okRun?.village_coverage.find((c) => c.village_id === v.id)
                  return {
                    id: v.id,
                    label: v.name.replace(/^Synthetic /, ''),
                    total: v.verified_kit_demand,
                    part: okRun ? (cov?.allocated_kits ?? 0) : undefined,
                    tone: !v.reachable && v.verified_kit_demand > 0 ? 'crit' : cov && cov.unmet_kits > 0 ? 'warn' : '',
                    href: '/villages?id=' + v.id,
                    note:
                      v.contact_status === 'verification_required'
                        ? 'No verified contact. Silence is not zero need.'
                        : v.reported_kit_demand !== v.verified_kit_demand
                          ? v.reported_kit_demand + ' reported, ' + v.verified_kit_demand + ' verified'
                          : undefined,
                  }
                })}
            />
          )}
        </section>

        <section className="ov-svc" aria-label="System readiness">
          <div className="card-h">
            <h2>System readiness</h2>
          </div>
          <State q={integrations} />
          {integrations.data && <Readiness list={integrations.data.data} />}
          {integrations.data && !integrations.data.data.length && <Empty>No integration status available.</Empty>}
          <details className="diag">
            <summary>Technical diagnostics</summary>
            <dl>
              {integrations.data?.data.map((i) => (
                <div key={i.name}>
                  <dt>
                    {human(i.name)} <small>{human(i.state)}</small>
                  </dt>
                  <dd>{i.detail}</dd>
                </div>
              ))}
            </dl>
          </details>
        </section>
      </div>
    </div>
  )
}
type Ready = { tone: 'ok' | 'warn' | 'crit' | 'mute'; state: string; note: string }
function Readiness({ list }: { list: S['Integration'][] }) {
  const st = (n: string) => list.find((i) => i.name === n)?.state
  const any = (ns: string[]) => ns.some((n) => st(n) === 'available')
  const known = (ns: string[]) => ns.some((n) => st(n) !== undefined)
  const unknown: Ready = { tone: 'mute', state: 'Health unknown', note: 'No status reported' }
  const comms: Ready = !known(['sms_simulator', 'android_sms', 'twilio', 'exotel'])
    ? unknown
    : any(['android_sms', 'twilio', 'exotel'])
      ? { tone: 'ok', state: 'Gateway configured', note: 'Live delivery health is not monitored here' }
      : st('sms_simulator') === 'available'
        ? { tone: 'warn', state: 'Simulation mode', note: 'Labelled simulator only. No carrier gateway is configured.' }
        : { tone: 'crit', state: 'Unavailable', note: 'No message intake is configured' }
  const intel: Ready = !known(['gemini', 'featherless'])
    ? unknown
    : any(['gemini', 'featherless'])
      ? { tone: 'ok', state: 'AI extraction configured', note: 'Every extraction still needs human verification' }
      : {
          tone: 'warn',
          state: 'Rules-based fallback',
          note: 'Structured phrases are parsed by rules. Other messages go to manual review.',
        }
  const solver = st('solver')
  const alloc: Ready =
    solver === undefined
      ? unknown
      : solver === 'available'
        ? { tone: 'ok', state: 'Ready', note: 'Mathematical optimisation. Plans need human approval.' }
        : { tone: 'crit', state: 'Unavailable', note: 'Recommendations cannot be generated' }
  const db = st('database')
  const data: Ready =
    db === undefined
      ? unknown
      : db === 'available'
        ? { tone: 'ok', state: 'Ready', note: 'Records and audit trail are stored' }
        : { tone: 'crit', state: 'Unavailable', note: 'Records cannot be read or written' }
  const rows: [string, typeof RadioTower, Ready][] = [
    ['Communication network', RadioTower, comms],
    ['Intelligence engine', BrainCircuit, intel],
    ['Allocation engine', Calculator, alloc],
    ['Data infrastructure', Database, data],
  ]
  return (
    <ul className="ready">
      {rows.map(([name, Icon, r]) => (
        <li key={name} className={'ready-' + r.tone}>
          <span className="ready-ico" aria-hidden>
            <Icon size={18} />
          </span>
          <span className="ready-t">
            <b>{name}</b>
            <span className="ready-s">
              <i aria-hidden /> {r.state}
            </span>
            <small>{r.note}</small>
          </span>
        </li>
      ))}
    </ul>
  )
}
const auditTypes: S['AuditEventType'][] = [
  'message_accepted',
  'message_replayed',
  'extraction_completed',
  'extraction_failed',
  'report_verified',
  'report_rejected',
  'report_corrected',
  'duplicate_confirmed',
  'duplicate_rejected',
  'inventory_updated',
  'fleet_updated',
  'road_closed',
  'road_reopened',
  'inventory_simulated',
  'allocation_created',
  'allocation_approved',
  'allocation_rejected',
  'allocation_revised',
]
export function Audit() {
  const [params, setParams] = useState('')
  const [offset, setOffset] = useState(0)
  const [error, setError] = useState('')
  const events = useApi<S['AuditPage']>('audit-events?limit=25&offset=' + offset + '&' + params)
  function apply(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const filters = new URLSearchParams()
    new FormData(e.currentTarget).forEach((val, key) => {
      const v = String(val).trim()
      if (v) filters.set(key, key.startsWith('occurred') ? new Date(v).toISOString() : v)
    })
    if ((filters.get('occurred_from') ?? '') > (filters.get('occurred_to') ?? 'z'))
      return setError('Start must precede end.')
    setError('')
    setOffset(0)
    setParams(filters.toString())
    if (params === filters.toString()) events.refresh()
  }
  const rows = events.data?.data ?? []
  const fams = ['msg', 'ext', 'rev', 'road', 'plan', 'res'] as const
  const famName = {
    msg: 'Messages',
    ext: 'Extraction',
    rev: 'Review',
    road: 'Roads',
    plan: 'Allocation',
    res: 'Resources',
  }
  const counts = fams.map((f) => rows.filter((a) => family(a.event_type) === f).length)
  const peak = Math.max(1, ...counts)
  return (
    <div className="ops audit-grid">
      <aside className="audit-side">
        <form
          className="panel ops-fields"
          onSubmit={apply}
          onReset={() => {
            setParams('')
            setOffset(0)
            setError('')
          }}
        >
          <label>
            Event type
            <select name="event_type">
              <option value="">All events</option>
              {auditTypes.map((t) => (
                <option key={t} value={t}>
                  {human(t)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Allocation run ID
            <input
              name="allocation_run_id"
              placeholder="Full UUID"
              pattern="[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}"
            />
          </label>
          <label>
            From · local time
            <input name="occurred_from" type="datetime-local" step="1" />
          </label>
          <label>
            To · local time
            <input name="occurred_to" type="datetime-local" step="1" />
          </label>
          <div className="ops-row">
            <button className="primary">Apply filters</button>
            <button type="reset">Clear</button>
          </div>
        </form>
        {events.loading && <Skeleton rows={5} h={50} />}
        {events.data && (
          <section className="panel audit-mix" aria-label="Event mix on this page">
            <h2>Event mix</h2>
            <small>{rows.length} events on this page · tile brightness is the share of the busiest kind</small>
            <div className="mix">
              {fams.map((f, i) => {
                const Icon = familyIcon[f]
                return (
                  <div
                    key={f}
                    className={'mix-t ev-' + f + (counts[i] ? '' : ' zero')}
                    style={{ ['--k' as string]: counts[i] / peak }}
                  >
                    <Icon size={15} aria-hidden />
                    <b>{counts[i]}</b>
                    <span>{famName[f]}</span>
                  </div>
                )
              })}
            </div>
          </section>
        )}
      </aside>
      {error && <p role="alert">{error}</p>}
      <section className="panel audit-main">
        <div className="ops-row">
          <h2>Decision history {events.data && '· ' + events.data.page.total}</h2>
          <button onClick={events.refresh}>Refresh</button>
        </div>
        <p>Actor labels are supplied by operators using a shared credential. All results use Indian Standard Time.</p>
        <State q={events} />
        {events.data && (
          <>
            <EventRows rows={events.data.data} />
            <Pager page={events.data.page} set={setOffset} />
          </>
        )}
      </section>
    </div>
  )
}
function method(r: ReportRow) {
  if (r.evidence_summary.startsWith('Structured SMS parser')) return 'Structured parser'
  if (r.evidence_summary.startsWith('Deterministic parser')) return 'Deterministic parser'
  if (r.evidence_summary.startsWith('Language model extraction')) return 'Language model'
  if (r.evidence_summary.startsWith('Seeded demonstration')) return 'Seeded record'
  return 'Method unavailable'
}
function ReportLink({ id }: { id: string }) {
  return (
    <a className="ops-link" href={'/verification?id=' + id}>
      Inspect {id.slice(-8)} ↗
    </a>
  )
}
function Source({ m }: { m: S['IncomingMessage'] }) {
  return (
    <div className="ops-row">
      <Badge value={m.source} />
      {m.data_origin === 'provider' && <small>Provider · stored webhook</small>}
    </div>
  )
}
function Message({ id }: { id: string }) {
  const q = useApi<S['IncomingMessage']>('messages/' + encodeURIComponent(id))
  const [show, setShow] = useState(false)
  const m = q.data
  return (
    <>
      <State q={q} />
      {m && (
        <>
          <Source m={m} />
          <small>
            {date(m.received_at)} · Language hint {m.language_hint}
          </small>
          <button aria-expanded={show} onClick={() => setShow(!show)}>
            {show ? 'Hide' : 'Reveal'} private SMS
          </button>
          {show && <blockquote dir="auto">{m.raw_text}</blockquote>}
        </>
      )}
    </>
  )
}
function mutationError(e: unknown) {
  return e instanceof Error ? e.message : 'Request failed. Check the current record before retrying.'
}
function Feedback({ error }: { error: string }) {
  return (
    <>
      {error && (
        <div role="alert" className="ops-error">
          <TriangleAlert size={16} /> {error}
        </div>
      )}
    </>
  )
}
function Simulator() {
  const event = useApi<S['DisasterEventEnvelope']>('disaster-events/active')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState<S['SimulationResponse']>()
  const previous = useRef<{ key: string; body: string } | null>(null)
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || !event.data?.data) return
    const f = new FormData(e.currentTarget)
    const raw_text = String(f.get('raw_text')).trim()
    setError('')
    setResult(undefined)
    if (!/^(HELP|SAFE|RESCUE|MEDICAL|मदद|सुरक्षित|बचाव|चिकित्सा|ସହାୟତା|ସୁରକ୍ଷିତ|ଉଦ୍ଧାର|ଚିକିତ୍ସା)\s*\|/i.test(raw_text))
      return setError('Use a structured request beginning with HELP |, SAFE |, MEDICAL | or RESCUE |.')
    const request: S['SimulationRequest'] = {
      disaster_event_id: event.data.data.id,
      language_hint: f.get('language_hint') as S['LanguageHint'],
      raw_text,
    }
    if (!confirm('Store a synthetic message and report in ' + event.data.data.name + '?')) return
    setBusy(true)
    try {
      const body = JSON.stringify(request)
      if (previous.current?.body !== body) previous.current = { body, key: crypto.randomUUID() }
      const res = await api<S['SimulationResponse']>('messages/simulations', 'POST', request, previous.current.key)
      setResult(res)
      previous.current = null
    } catch (err) {
      setError(mutationError(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <details className="panel">
      <summary>Structured SMS simulator</summary>
      <State q={event} />
      {event.data && !event.data.data && <Empty>No active event.</Empty>}
      {event.data?.data && (
        <form onSubmit={submit} className="ops-stack">
          <p>
            Creates a persistent simulator record in {event.data.data.name}. This uses the structured parser and sends
            no cellular SMS. Enter synthetic content only.
          </p>
          <label>
            Structured SMS
            <textarea
              required
              rows={3}
              maxLength={1000}
              name="raw_text"
              placeholder="HELP | VILLAGE=Synthetic Danpur | KITS=8"
            />
          </label>
          <div className="ops-fields">
            <label>
              Language hint
              <select name="language_hint">
                {['unknown', 'english', 'odia', 'hindi', 'mixed'].map((l) => (
                  <option key={l}>{l}</option>
                ))}
              </select>
            </label>
            <button disabled={busy} className="primary">
              {busy ? 'Submitting…' : 'Store simulation'}
            </button>
          </div>
          <Feedback error={error} />
          {result && (
            <div role="status">
              {result.idempotent_replay ? 'Previous submission found' : 'Simulation recorded'} ·{' '}
              {human(result.extracted_report.status)} · <ReportLink id={result.extracted_report.id} />
            </div>
          )}
        </form>
      )}
    </details>
  )
}
export function Inbox() {
  const [offset, setOffset] = useState(0)
  const [source, setSource] = useState('')
  const [query, setQuery] = useState('')
  const selected = routeParam('msg')
  const messages = useApi<S['MessagePage']>(
    'messages?limit=40&offset=' + offset + (source ? '&source=' + source : ''),
    true,
  )
  const reports = useApi<S['ExtractedReportPage']>('extracted-reports?limit=200', true)
  const places = useApi<S['VillagePage']>('villages?limit=200')
  const rows = messages.data?.data.filter((m) => {
    const r = reports.data?.data.find((v) => v.id === m.extracted_report_id)
    const v = places.data?.data.find((v) => v.id === r?.village_id)
    return [
      m.raw_text,
      m.source,
      m.language_hint,
      m.id,
      m.extracted_report_id,
      v?.name,
      r && human(r.status),
      r && method(r),
    ]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase())
  })
  const current = messages.data?.data.find((m) => m.id === selected)
  const currentReport = reports.data?.data.find((r) => r.id === current?.extracted_report_id)
  const counts = reports.data?.data.reduce<Record<string, number>>(
    (acc, r) => ((acc[r.status] = (acc[r.status] ?? 0) + 1), acc),
    {},
  )
  return (
    <div className="ops">
      <div className="inbox-strip">
        {(['needs_review', 'extraction_failed', 'verified', 'rejected'] as const).map((s) => (
          <a key={s} href={'/verification?status=' + s} className={'strip-cell s-' + s}>
            <span>{human(s)}</span>
            <b className="mono">
              <Num value={counts ? (counts[s] ?? 0) : null} />
            </b>
          </a>
        ))}
        <div className="strip-cell muted">
          <span>Messages on record</span>
          <b className="mono">
            <Num value={messages.data?.page.total ?? null} />
          </b>
        </div>
      </div>
      {counts && (
        <div
          className="pipe"
          role="img"
          aria-label={
            'Report status mix: ' +
            Object.entries(counts)
              .map(([k, n]) => human(k) + ' ' + n)
              .join(', ')
          }
        >
          {(['verified', 'needs_review', 'extraction_failed', 'rejected'] as const).map((st) =>
            counts[st] ? (
              <i
                key={st}
                className={'pipe-' + st}
                style={{ flexGrow: counts[st] }}
                title={human(st) + ' · ' + counts[st]}
              />
            ) : null,
          )}
        </div>
      )}
      <Simulator />
      <div className={'split' + (current ? ' open' : '')}>
        <section className="panel split-list">
          <div className="ops-fields toolbar">
            <label>
              Search this page
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="SMS text, village, ID or status"
              />
            </label>
            <label>
              Source
              <select
                value={source}
                onChange={(e) => {
                  setSource(e.target.value)
                  setOffset(0)
                }}
              >
                <option value="">All sources</option>
                {['android_sms', 'simulator', 'twilio', 'exotel'].map((s) => (
                  <option key={s} value={s}>
                    {human(s)}
                  </option>
                ))}
              </select>
            </label>
            <a className="ops-link" href="/verification">
              Review queue ↗
            </a>
          </div>
          <p className="fine">
            Private SMS text is hidden in this list. Select a message to inspect it, or open its report for authorised
            review. Provider messages reflect stored webhooks only.
          </p>
          <State q={messages} />
          <State q={reports} />
          <State q={places} />
          {!rows && messages.loading && <Skeleton rows={6} h={30} />}
          {rows &&
            (!rows.length ? (
              <Empty>No matching messages on this page.</Empty>
            ) : (
              <Table headers={['Received', 'Source', 'Village', 'Extraction', 'Review', 'Report']}>
                {rows.map((m) => {
                  const r = reports.data?.data.find((v) => v.id === m.extracted_report_id)
                  const v = places.data?.data.find((v) => v.id === r?.village_id)
                  return (
                    <tr
                      key={m.id}
                      className={'pickable' + (m.id === selected ? ' picked' : '')}
                      onClick={(e) => {
                        if ((e.target as HTMLElement).closest('a')) return
                        setParams({ msg: m.id === selected ? null : m.id })
                      }}
                    >
                      <td>
                        <button
                          className="linkish row-open"
                          aria-label={'Inspect message received ' + date(m.received_at)}
                          aria-pressed={m.id === selected}
                          onClick={(e) => {
                            e.stopPropagation()
                            setParams({ msg: m.id === selected ? null : m.id })
                          }}
                        >
                          <span className="mono">{date(m.received_at)}</span>
                        </button>
                        <small>Hint · {m.language_hint}</small>
                      </td>
                      <td>
                        <Source m={m} />
                      </td>
                      <td>{v ? <VillageLink v={v} /> : r ? 'Unresolved' : 'See report'}</td>
                      <td>{r ? method(r) : 'See report'}</td>
                      <td>{r ? <Badge value={r.status} /> : 'See report'}</td>
                      <td>
                        <ReportLink id={m.extracted_report_id} />
                      </td>
                    </tr>
                  )
                })}
              </Table>
            ))}
          {reports.data && reports.data.page.total > 200 && (
            <p>Extraction details here cover the newest 200 reports. Inspect older reports individually.</p>
          )}
          {messages.data && <Pager page={messages.data.page} set={setOffset} />}
        </section>
        {current && (
          <aside className="panel split-detail" aria-label="Message details">
            <header className="sec-head">
              <h2>
                Message <span className="mono">{current.id.slice(-8)}</span>
              </h2>
              <button className="cc-x" aria-label="Close message details" onClick={() => setParams({ msg: null })}>
                ×
              </button>
            </header>
            <Message id={current.id} key={current.id} />
            {currentReport ? (
              <div className="extract">
                <div className="eyebrow">Extraction</div>
                <div className="ops-row">
                  <Badge value={currentReport.status} />
                  <span>{method(currentReport)}</span>
                </div>
                <dl className="pick-dl">
                  <dt>Village</dt>
                  <dd>
                    {places.data?.data.find((v) => v.id === currentReport.village_id)?.name ??
                      (currentReport.village_id ? 'Unavailable' : 'Unresolved')}
                  </dd>
                  <dt>Reported kits</dt>
                  <dd>{currentReport.status === 'extraction_failed' ? '—' : currentReport.reported_kit_quantity}</dd>
                  <dt>Verified kits</dt>
                  <dd>{currentReport.verified_kit_quantity ?? 'Not verified'}</dd>
                  <dt>Urgency</dt>
                  <dd>
                    <Badge value={currentReport.urgency} />
                  </dd>
                  <dt>Safety</dt>
                  <dd>
                    <Badge value={currentReport.safety_status} />
                  </dd>
                  <dt>Confidence</dt>
                  <dd>
                    <Badge value={currentReport.confidence} />
                  </dd>
                </dl>
                <a className="btn primary" href={'/verification?id=' + currentReport.id}>
                  {currentReport.status === 'needs_review' || currentReport.status === 'extraction_failed'
                    ? 'Open human review'
                    : 'Open report'}
                </a>
              </div>
            ) : (
              <p className="fine">Extraction details are outside the newest 200 reports.</p>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}
function uncertainties(r: ReportRow, village?: Village) {
  const f: string[] = []
  if (r.status === 'extraction_failed') f.push('Extraction failed. Every field needs manual entry from the SMS.')
  if (!r.village_id) f.push('Village not resolved from the message.')
  else if (!village) f.push('Resolved village is not in the current village list.')
  if (r.confidence !== 'high') f.push('Extraction confidence is ' + r.confidence + '.')
  if (r.urgency === 'unknown') f.push('Urgency was not stated.')
  if (r.safety_status === 'unknown') f.push('Safety was not stated.')
  if (r.status !== 'extraction_failed' && r.reported_kit_quantity === 0) f.push('No kit quantity was reported.')
  return f
}
function ReportSummary({ r, places }: { r: ReportRow; places: Village[] }) {
  const village = places.find((v) => v.id === r.village_id)
  const flags = r.status === 'verified' || r.status === 'rejected' ? [] : uncertainties(r, village)
  return (
    <>
      <div className="ops-row">
        <Badge value={r.status} />
        {village ? <VillageLink v={village} /> : r.village_id ? 'Village details unavailable' : 'Village unresolved'}
      </div>
      {flags.length > 0 && (
        <ul className="flags" aria-label="Needs your judgement">
          {flags.map((x) => (
            <li key={x}>
              <TriangleAlert size={13} /> {x}
            </li>
          ))}
        </ul>
      )}
      <div className="sms-box">
        <div className="eyebrow">Original message</div>
        <Message id={r.incoming_message_id} />
      </div>
      <div className="extract">
        <div className="eyebrow">Extracted · {method(r)}</div>
        <dl className="pick-dl wide">
          <dt>Reported kits</dt>
          <dd className="mono">{r.status === 'extraction_failed' ? '—' : r.reported_kit_quantity}</dd>
          <dt>Verified kits</dt>
          <dd className="mono">{r.verified_kit_quantity ?? '—'}</dd>
          <dt>Urgency</dt>
          <dd>
            <Badge value={r.urgency} />
          </dd>
          <dt>Safety</dt>
          <dd>
            <Badge value={r.safety_status} />
          </dd>
          <dt>Confidence</dt>
          <dd>
            <Badge value={r.confidence} kind="confidence" />
          </dd>
        </dl>
        <p className="fine">{r.evidence_summary || 'No evidence summary available.'}</p>
      </div>
      {r.extraction_error && <div className="ops-error">{r.extraction_error}</div>}
      {r.needs.length > 0 && (
        <ul className="needs">
          {r.needs.map((n, i) => (
            <li key={i}>
              <strong>
                {human(n.category)} · {n.quantity}
              </strong>{' '}
              · {n.urgency} urgency · {n.confidence} confidence
              <small>{n.evidence ? 'Evidence · ' + n.evidence : 'No evidence recorded for this need.'}</small>
            </li>
          ))}
        </ul>
      )}
      {!r.needs.length && <small>No supporting need excerpts available.</small>}
      {r.incident_id && (
        <small>
          Incident · <span className="mono">{r.incident_id}</span>
        </small>
      )}
      {r.reviewed_at && (
        <small>
          Reviewer label · {r.reviewer_label} · {date(r.reviewed_at)}
        </small>
      )}
    </>
  )
}
function Actor() {
  return (
    <label>
      Reviewer label
      <input required name="reviewer_label" maxLength={80} pattern=".*\S.*" placeholder="Recorded in the audit trail" />
    </label>
  )
}
function ReviewForm({ r, places, onSave }: { r: ReportRow; places: Village[]; onSave: (report: ReportRow) => void }) {
  const correction = r.status === 'verified'
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reject, setReject] = useState(false)
  const [needs, setNeeds] = useState<S['OtherNeedInput'][]>(() =>
    r.needs.flatMap((n) =>
      n.category === 'relief_kit' ? [] : [{ category: n.category, quantity: n.quantity, urgency: n.urgency }],
    ),
  )
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    const f = new FormData(e.currentTarget)
    const request: S['ReviewRequest'] = {
      decision: correction ? 'correct' : reject ? 'reject' : 'verify',
      reviewer_label: String(f.get('reviewer_label')).trim(),
    }
    if (!reject) request.verified_kit_quantity = Number(f.get('kits'))
    if (!reject && !correction) {
      request.village_id = String(f.get('village'))
      request.urgency = f.get('urgency') as S['Urgency']
      request.safety_status = f.get('safety') as S['SafetyStatus']
      request.other_needs = needs.map((_, i) => ({
        quantity: Number(f.get('qty' + i)),
        category: f.get('cat' + i) as S['NonKitCategory'],
        urgency: f.get('urg' + i) as S['Urgency'],
      }))
    }
    const target = places.find((v) => v.id === (request.village_id ?? r.village_id))?.name ?? r.village_id
    if (
      !confirm(
        reject
          ? 'Reject this report and exclude it from demand?'
          : (correction ? 'Correct' : 'Verify') +
              ' ' +
              request.verified_kit_quantity +
              ' kits for ' +
              target +
              '? This updates verified demand.',
      )
    )
      return
    setBusy(true)
    setError('')
    try {
      const current = await api<ReportRow>('extracted-reports/' + r.id, 'GET')
      if (current.updated_at !== r.updated_at)
        throw new Error('Another decision changed this report. Reload to inspect the current record.')
      const res = await api<S['ReviewResponse']>('extracted-reports/' + r.id + '/reviews', 'POST', request)
      onSave(res.extracted_report)
    } catch (err) {
      setError(mutationError(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form onSubmit={submit} className="panel ops-stack">
      <h2>{correction ? 'Correct verified kits' : 'Human review'}</h2>
      {!correction && (
        <label>
          Decision
          <select value={reject ? 'reject' : 'verify'} onChange={(e) => setReject(e.target.value === 'reject')}>
            <option value="verify">Verify report</option>
            <option value="reject">Reject report</option>
          </select>
        </label>
      )}
      {reject ? (
        <p>Rejecting excludes this report from demand.</p>
      ) : (
        <>
          <p>
            {correction
              ? 'Only the kit quantity can change. Earlier plans retain their original inputs.'
              : 'Compare the SMS and evidence before verifying. People and family counts never become kits. Only verification contributes to demand.'}
          </p>
          {!correction && (
            <>
              <label>
                Village
                <select name="village" required defaultValue={r.village_id ?? ''}>
                  <option value="">Choose a village</option>
                  {places.map((v) => (
                    <option value={v.id} key={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="ops-fields">
                <label>
                  Safety
                  <select name="safety" defaultValue={r.safety_status}>
                    {['unknown', 'safe', 'unsafe'].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Urgency
                  <select name="urgency" defaultValue={r.urgency}>
                    {urgent.map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              </div>
            </>
          )}
          <label>
            Verified kit quantity
            <input
              required
              min={0}
              max={10000}
              type="number"
              name="kits"
              defaultValue={
                correction
                  ? (r.verified_kit_quantity ?? '')
                  : r.status === 'extraction_failed'
                    ? ''
                    : r.reported_kit_quantity
              }
            />
          </label>
          {!correction && (
            <>
              {needs.map((n, i) => (
                <div className="ops-fields" key={i}>
                  <label>
                    Other need
                    <select
                      name={'cat' + i}
                      value={n.category}
                      onChange={(e) =>
                        setNeeds(
                          needs.map((a, j) =>
                            i === j
                              ? {
                                  ...a,
                                  category: e.target.value as S['NonKitCategory'],
                                }
                              : a,
                          ),
                        )
                      }
                    >
                      {['rescue', 'medical', 'other'].map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Quantity
                    <input
                      name={'qty' + i}
                      type="number"
                      min={0}
                      required
                      value={Number.isNaN(n.quantity) ? '' : n.quantity}
                      onChange={(e) =>
                        setNeeds(needs.map((a, j) => (i === j ? { ...a, quantity: e.target.valueAsNumber } : a)))
                      }
                    />
                  </label>
                  <label>
                    Urgency
                    <select
                      name={'urg' + i}
                      value={n.urgency}
                      onChange={(e) =>
                        setNeeds(
                          needs.map((a, j) =>
                            i === j
                              ? {
                                  ...a,
                                  urgency: e.target.value as S['Urgency'],
                                }
                              : a,
                          ),
                        )
                      }
                    >
                      {urgent.map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  </label>
                  <button type="button" onClick={() => setNeeds(needs.filter((_, j) => i !== j))}>
                    Remove
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => setNeeds([...needs, { category: 'other', quantity: 0, urgency: 'unknown' }])}
              >
                + Add non-kit need
              </button>
            </>
          )}
        </>
      )}
      <Actor />
      <Feedback error={error} />
      <button className="primary" disabled={busy}>
        {busy ? 'Saving…' : reject ? 'Reject report' : correction ? 'Save correction' : 'Verify report'}
      </button>
    </form>
  )
}
function QueueRail({ current, places }: { current: string; places: Village[] }) {
  const q = useApi<S['ExtractedReportPage']>('extracted-reports?limit=30&status=needs_review', true)
  const failed = useApi<S['ExtractedReportPage']>('extracted-reports?limit=30&status=extraction_failed', true)
  const rows = [...(failed.data?.data ?? []), ...(q.data?.data ?? [])]
  return (
    <nav className="panel qrail" aria-label="Review queue">
      <header className="sec-head">
        <h2>Queue</h2>
        <span className="tag mono">{rows.length}</span>
      </header>
      <State q={q} />
      {!rows.length && q.data && <Empty>Nothing waiting for review.</Empty>}
      <ul>
        {rows.map((r) => {
          const v = places.find((x) => x.id === r.village_id)
          return (
            <li key={r.id}>
              <a href={'/verification?id=' + r.id} aria-current={r.id === current ? 'true' : undefined}>
                <span className={'qdot s-' + r.status} aria-hidden />
                <span className="qtext">
                  <b>{v?.name.replace(/^Synthetic /, '') ?? 'Village unresolved'}</b>
                  <small>
                    {r.status === 'extraction_failed'
                      ? 'Extraction failed'
                      : r.reported_kit_quantity + ' kits reported'}{' '}
                    · {r.urgency}
                  </small>
                </span>
                <small className="mono">{r.id.slice(-4)}</small>
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
function ReportDetail({ id, places }: { id: string; places: Village[] }) {
  const q = useApi<ReportRow>('extracted-reports/' + encodeURIComponent(id))
  const [saved, setSaved] = useState<ReportRow>()
  const r = saved ?? q.data
  return (
    <div className="review">
      <QueueRail current={id} places={places} />
      <div className="review-main">
        <div className="ops-row">
          <a className="ops-link" href="/verification">
            ← Back to queue
          </a>
          <a className="ops-link" href="/inbox">
            SMS inbox ↗
          </a>
        </div>
        <State q={q} />
        {!r && q.loading && <Skeleton rows={8} h={20} />}
        {saved && (
          <div className="panel decided" role="status">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden>
              <circle cx="12" cy="12" r="10" />
              <path d="M7 12.5l3.2 3.2L17 9" />
            </svg>
            <span>
              Decision recorded · {saved.status} ·{' '}
              <a className="ops-link" href="/verification?tab=duplicates">
                Check duplicate suggestions ↗
              </a>
            </span>
          </div>
        )}
        {r && (
          <div className="ops-pair">
            <section className="panel ops-stack">
              <header className="sec-head">
                <h2>
                  Report <span className="mono">{id.slice(-8)}</span>
                </h2>
                <small>{date(r.created_at)}</small>
              </header>
              <ReportSummary r={r} places={places} />
            </section>
            {r.status !== 'rejected' && <ReviewForm key={r.updated_at} r={r} places={places} onSave={setSaved} />}
          </div>
        )}
      </div>
    </div>
  )
}
function Duplicate({
  candidate: c,
  places,
  refresh,
}: {
  candidate: S['DuplicateCandidate']
  places: Village[]
  refresh: (status: string) => void
}) {
  const a = useApi<ReportRow>('extracted-reports/' + c.report_a_id)
  const b = useApi<ReportRow>('extracted-reports/' + c.report_b_id)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function decide(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || !a.data || !b.data) return
    const submitter = (e.nativeEvent as SubmitEvent).submitter
    if (!(submitter instanceof HTMLButtonElement)) return
    const request: S['DuplicateDecisionRequest'] = {
      decision: submitter.value as S['DuplicateDecisionRequest']['decision'],
      reviewer_label: String(new FormData(e.currentTarget).get('reviewer_label')).trim(),
    }
    const same = request.decision === 'confirm_same'
    if (
      !confirm(
        same ? 'Link as one incident and keep only the maximum verified kit count?' : 'Keep both reports separate?',
      )
    )
      return
    setError('')
    setBusy(true)
    try {
      const fresh = await Promise.all([a.data, b.data].map((r) => api<ReportRow>('extracted-reports/' + r.id)))
      if (fresh[0].updated_at !== a.data.updated_at || fresh[1].updated_at !== b.data.updated_at)
        throw new Error('Reports have changed. Reload and compare again.')
      const result = await api<S['DuplicateCandidate']>('duplicate-candidates/' + c.id + '/decisions', 'POST', request)
      refresh(human(result.status))
    } catch (err) {
      setError(mutationError(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="ops-stack">
      <p>{c.reason}</p>
      <div className="ops-pair">
        {[a, b].map((q, i) => (
          <div key={i} className="ops-stack ops-side">
            <State q={q} />
            {q.data && (
              <>
                <ReportLink id={q.data.id} />
                <ReportSummary r={q.data} places={places} />
              </>
            )}
          </div>
        ))}
      </div>
      <Feedback error={error} />
      {c.status === 'suggested' && (
        <form onSubmit={decide} className="ops-stack">
          <p>
            Confirm only when both describe the same incident. Linking keeps the maximum verified quantity. Distinct
            reports retain separate quantities.
          </p>
          <Actor />
          <div className="ops-row">
            <button disabled={busy || !a.data || !b.data} value="reject_distinct">
              Keep distinct
            </button>
            <button disabled={busy || !a.data || !b.data} value="confirm_same" className="primary">
              Confirm same incident
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
function Duplicates({ places }: { places: Village[] }) {
  const [offset, setOffset] = useState(0)
  const [open, setOpen] = useState('')
  const [saved, setSaved] = useState<string>()
  const [status, setStatus] = useState('suggested')
  const q = useApi<S['DuplicatePage']>('duplicate-candidates?limit=25&offset=' + offset + '&status=' + status, true)
  return (
    <section className="panel">
      <div className="ops-row">
        <h2>Duplicate review</h2>
        <label>
          Decision status
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value)
              setOffset(0)
              setSaved(undefined)
              setOpen('')
            }}
          >
            {['suggested', 'confirmed_same', 'rejected_distinct'].map((s) => (
              <option key={s} value={s}>
                {human(s)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {saved && <p role="status">Decision recorded · {saved}</p>}
      <p>Suggestions require human review. Equal quantities alone do not establish a match.</p>
      <State q={q} />
      {q.data && (
        <>
          {!q.data.data.length && <Empty>No duplicate candidates.</Empty>}
          {q.data.data.map((c) => (
            <div key={c.id}>
              <button
                className="ops-list"
                aria-expanded={open === c.id}
                onClick={() => setOpen(open === c.id ? '' : c.id)}
              >
                {open === c.id ? '−' : '+'} {c.report_a_id.slice(-8)} / {c.report_b_id.slice(-8)} · score {c.score}{' '}
                <Badge value={c.status} /> {c.reviewer_label && 'Reviewer · ' + c.reviewer_label}
              </button>
              {open === c.id && (
                <Duplicate
                  candidate={c}
                  places={places}
                  refresh={(result) => {
                    setSaved(result)
                    setOpen('')
                    q.refresh()
                  }}
                />
              )}
            </div>
          ))}
          <Pager page={q.data.page} set={setOffset} />
        </>
      )}
    </section>
  )
}
function Contacts() {
  const q = useApi<S['VerificationQueue']>('verification-queue?limit=200', true)
  const p = useApi<S['VerificationPriorities']>('verification-priorities', true)
  return (
    <section className="panel">
      <h2>Contact checks</h2>
      <p>
        Silence adds no relief demand. Check villages with missing or stale contact. This score ranks follow-up calls
        only.
      </p>
      <State q={q} />
      <State q={p} />
      {q.data &&
        (!q.data.data.length ? (
          <Empty>No villages awaiting contact verification.</Empty>
        ) : (
          <Table headers={['Village', 'Last message', 'Contact', 'Follow-up band', 'Reasons']}>
            {[...q.data.data]
              .sort(
                (a, b) =>
                  Number(p.data?.data.find((r) => r.village_id === b.id)?.priority_score ?? 0) -
                  Number(p.data?.data.find((r) => r.village_id === a.id)?.priority_score ?? 0),
              )
              .map((v) => {
                const priority = p.data?.data.find((r) => r.village_id === v.id)
                return (
                  <tr key={v.id}>
                    <td>
                      <VillageLink v={v} />
                    </td>
                    <td>{date(v.last_message_at)}</td>
                    <td>
                      <Badge value={v.contact_status} />
                    </td>
                    <td>
                      {typeof priority?.priority_band === 'string' ? (
                        <Badge value={priority.priority_band} />
                      ) : (
                        'Unavailable'
                      )}
                    </td>
                    <td>
                      {Array.isArray(priority?.reasons)
                        ? human(priority.reasons.join(', ')) || 'No reasons listed'
                        : 'Unavailable'}
                    </td>
                  </tr>
                )
              })}
          </Table>
        ))}
    </section>
  )
}
function ReportsTable({ reports, places }: { reports: ReportRow[]; places: Village[] }) {
  return !reports.length ? (
    <Empty>No matching reports.</Empty>
  ) : (
    <ul className="rq" aria-label="Reports">
      {reports.map((r) => {
        const v = places.find((v) => v.id === r.village_id)
        return (
          <li key={r.id} className={'rq-card u-' + r.urgency + ' s-' + r.status}>
            <div className="rq-who">
              <span className="rq-village">
                {v ? <VillageLink v={v} /> : r.village_id ? 'Unavailable village' : 'Unresolved village'}
              </span>
              <span className="rq-meta">
                <ReportLink id={r.id} />
                <small>{date(r.created_at)}</small>
              </span>
            </div>
            <div className="rq-tags">
              <Badge value={r.status} />
              <span className="rq-k">Safety</span>
              <Badge value={r.safety_status} />
              <span className="rq-k">Urgency</span>
              <Badge value={r.urgency} />
              <span className="rq-k">Confidence</span>
              <span className="rq-conf">{r.confidence}</span>
            </div>
            <div className="rq-kits">
              <span>
                <small>Reported kits</small>
                <b>{r.status === 'extraction_failed' ? '—' : r.reported_kit_quantity}</b>
              </span>
              <span className="rq-arrow" aria-hidden>
                →
              </span>
              <span className={r.verified_kit_quantity == null ? 'rq-pending' : 'rq-ok'}>
                <small>Verified kits</small>
                <b>{r.verified_kit_quantity ?? '—'}</b>
              </span>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
function Queue({ places }: { places: Village[] }) {
  const [status, setStatus] = useState(routeParam('status') ?? 'needs_review')
  const [offset, setOffset] = useState(0)
  const reports = useApi<S['ExtractedReportPage']>(
    'extracted-reports?limit=30&offset=' + offset + (status ? '&status=' + encodeURIComponent(status) : ''),
    true,
  )
  const statuses: S['ReportStatus'][] = [
    'needs_review',
    'extraction_failed',
    'verified',
    'rejected',
    'pending',
    'extracted',
  ]
  return (
    <section className="panel">
      <div className="sec-head">
        <h2>Report review</h2>
        <div className="seg" role="group" aria-label="Report status">
          {[
            ['needs_review', 'Needs review'],
            ['extraction_failed', 'Failed'],
            ['verified', 'Verified'],
            ['rejected', 'Rejected'],
            ['', 'All'],
          ].map(([s, l]) => (
            <button
              key={s}
              aria-pressed={status === s}
              onClick={() => {
                setStatus(s)
                setOffset(0)
              }}
            >
              {l}
            </button>
          ))}
        </div>
      </div>
      <label className="sr-label">
        Status
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value)
            setOffset(0)
          }}
        >
          <option value="">All reports</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {human(s)}
            </option>
          ))}
        </select>
      </label>
      <p className="fine">
        Review uncertain fields manually. Failed extractions appear separately under “extraction failed”. Inspect
        verified reports to correct quantities.
      </p>
      <State q={reports} />
      {!reports.data && reports.loading && <Skeleton rows={5} h={28} />}
      {reports.data && (
        <>
          <ReportsTable reports={reports.data.data} places={places} />
          <Pager page={reports.data.page} set={setOffset} />
        </>
      )}
    </section>
  )
}
export function Verification() {
  const tab = routeParam('tab') ?? 'reports',
    id = routeParam('id')
  const places = useApi<S['VillagePage']>('villages?limit=200')
  const summary = useSummary()
  const s = summary.data
  const n: Record<string, number | undefined> = {
    reports: s && s.reports_needs_review + s.reports_extraction_failed,
    duplicates: s?.duplicate_candidates_open,
    contacts: s?.verification_required_count,
  }
  return (
    <div className="ops">
      <State q={places} />
      {id ? (
        places.data && <ReportDetail id={id} places={places.data.data} />
      ) : (
        <>
          <nav className="tabs" aria-label="Verification views">
            {[
              ['reports', 'Reports'],
              ['duplicates', 'Duplicates'],
              ['contacts', 'Contacts'],
            ].map(([t, l]) => (
              <a key={t} aria-current={tab === t ? 'page' : undefined} href={'/verification?tab=' + t}>
                {l}
                {n[t] != null && <b className="mono">{n[t]}</b>}
              </a>
            ))}
          </nav>
          {tab === 'contacts' ? (
            <Contacts />
          ) : tab === 'duplicates' ? (
            <Duplicates places={places.data?.data ?? []} />
          ) : (
            <Queue places={places.data?.data ?? []} />
          )}
        </>
      )}
    </div>
  )
}
function VillageInspector({ id }: { id: string }) {
  const path = 'villages/' + encodeURIComponent(id)
  const [offset, setOffset] = useState(0)
  const detail = useApi<S['VillageDetail']>(path, true)
  const reports = useApi<S['ExtractedReportPage']>(path + '/reports?limit=25&offset=' + offset, true)
  const demand = useApi<S['VillageDemand']>(path + '/demand', true)
  const latest = useApi<S['AllocationRunPage']>('allocation-runs?limit=1', true)
  const priority = useApi<S['VerificationPriorities']>('verification-priorities', true)
  const graph = useApi<S['RoadNetwork']>('road-network')
  const places = useApi<S['VillagePage']>('villages?limit=200')
  const p = priority.data?.data.find((row) => row.village_id === id)
  const v = detail.data
  return (
    <>
      <a className="ops-link" href="/villages">
        ← All villages
      </a>
      <State q={detail} />
      {v && (
        <>
          <section className="panel">
            <div className="ops-row">
              <h2>{v.name}</h2>
              <Badge value={v.contact_status} />
              <Badge value={v.reachable ? 'reachable' : 'unreachable'} />
            </div>
            <p>
              {v.district} · {v.block ?? 'Block unavailable'} · {v.latitude}°, {v.longitude}° · Population{' '}
              {v.population ?? 'unknown'}
            </p>
            <div className="ops-row">
              Last message · {date(v.last_message_at)} <State q={priority} />
              {typeof p?.gap === 'string' && <Badge value={p.gap} />}
            </div>
            {v.contact_status === 'verification_required' && <p>Contact needs verification. Silence adds no demand.</p>}
            <Stats
              items={[
                ['Reported kits', v.reported_kit_demand],
                ['Verified kits', v.verified_kit_demand],
                ['Open incidents', v.active_incident_count],
              ]}
            />
          </section>
          {graph.data && (
            <section className="panel vi-map" aria-label="Location">
              <Atlas
                network={graph.data}
                villages={places.data?.data}
                run={
                  latest.data?.data[0] && ['optimal', 'feasible'].includes(latest.data.data[0].solver_status)
                    ? latest.data.data[0]
                    : null
                }
                selected={graph.data.nodes.find((n) => n.village_id === id)?.id ?? null}
              />
            </section>
          )}
          <div className="ops-pair">
            <section className="panel">
              <h2>Other needs</h2>
              <State q={demand} />
              {demand.data &&
                (!demand.data.other_needs.length ? (
                  <Empty>No other needs recorded.</Empty>
                ) : (
                  <Table headers={['Need', 'Reported', 'Verified']}>
                    {demand.data.other_needs.map((n) => (
                      <tr key={n.category}>
                        <td>{n.category}</td>
                        <td>{n.reported_quantity}</td>
                        <td>{n.verified_quantity}</td>
                      </tr>
                    ))}
                  </Table>
                ))}
              <p>Other needs stay separate from relief kits.</p>
            </section>
            <section className="panel">
              <h2>Latest solve</h2>
              <State q={latest} />
              {latest.data &&
                (latest.data.data[0] ? (
                  <PlanCard run={latest.data.data[0]} id={id} />
                ) : (
                  <Empty>No allocation runs.</Empty>
                ))}
            </section>
          </div>
          <section className="panel">
            <h2>Reports</h2>
            <State q={reports} />
            {reports.data && (
              <>
                <ReportsTable reports={reports.data.data} places={[v]} />
                <Pager page={reports.data.page} set={setOffset} />
              </>
            )}
          </section>
          <section className="panel">
            <h2>Incident records</h2>
            <p>Linked reports share an incident. Verified demand uses the maximum verified quantity per incident.</p>
            {demand.data &&
              (!demand.data.demand_records.length ? (
                <Empty>No verified demand records.</Empty>
              ) : (
                <Table headers={['Incident ID', 'Report', 'Urgency', 'Verified kits']}>
                  {demand.data.demand_records.map((r) => (
                    <tr key={r.id}>
                      <td>{r.incident_id}</td>
                      <td>
                        <ReportLink id={r.extracted_report_id} />
                      </td>
                      <td>{r.urgency}</td>
                      <td>{r.verified_quantity}</td>
                    </tr>
                  ))}
                </Table>
              ))}
          </section>
        </>
      )}
    </>
  )
}
export function Villages() {
  const id = routeParam('id')
  const [q, setQ] = useState('')
  const [status, setStatus] = useState('')
  const places = useApi<S['VillagePage']>(id ? null : 'villages?limit=200', true)
  const graph = useApi<S['RoadNetwork']>(id ? null : 'road-network', true)
  const [hover, setHover] = useState<string | null>(null)
  const rows = places.data?.data.filter(
    (v) =>
      (!status || v.contact_status === status) &&
      (v.name + ' ' + v.district).toLowerCase().includes(q.toLowerCase().trim()),
  )
  return (
    <div className="ops">
      {id ? (
        <VillageInspector id={id} />
      ) : (
        <div className="vsplit">
          <section className="panel vlist">
            <div className="ops-fields vtools">
              <label>
                Search villages or districts
                <input type="search" value={q} onChange={(e) => setQ(e.target.value)} />
              </label>
              <label>
                Contact state
                <select value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="">All villages</option>
                  {['verification_required', 'report_received', 'verified'].map((t) => (
                    <option key={t} value={t}>
                      {human(t)}
                    </option>
                  ))}
                </select>
              </label>
              <a className="ops-link" href="/verification?tab=contacts">
                Contact priorities ↗
              </a>
            </div>
            <p className="vnote">
              Zero verified kits can mean there is no verified report. Check contact before interpreting demand.
            </p>
            <State q={places} />
            {places.loading && <Skeleton rows={10} h={56} />}
            {rows &&
              (!rows.length ? (
                <Empty>No matching villages.</Empty>
              ) : (
                <Table
                  headers={[
                    'Village',
                    'Contact · access',
                    'Reported',
                    'Verified kits',
                    'Other needs',
                    'Last SMS (IST)',
                  ]}
                >
                  {rows.map((v) => (
                    <tr
                      key={v.id}
                      className={hover === v.id ? 'picked' : undefined}
                      onPointerEnter={() => setHover(v.id)}
                      onPointerLeave={() => setHover(null)}
                    >
                      <td>
                        <VillageLink v={v} />
                        <small>{v.district}</small>
                      </td>
                      <td className="vcontact">
                        <Badge value={v.contact_status} />
                        <small className={v.reachable ? undefined : 'vcut'}>
                          {v.reachable ? 'Reachable' : 'Unreachable · no open path'}
                        </small>
                      </td>
                      <td className="mono">{v.reported_kit_demand}</td>
                      <td className="mono">
                        <span className="kv">
                          {v.verified_kit_demand}
                          <Bar
                            value={v.verified_kit_demand}
                            max={Math.max(1, ...rows.map((x) => x.verified_kit_demand))}
                          />
                        </span>
                      </td>
                      <td className="vneeds" title={v.open_need_categories.join(', ') || undefined}>
                        {v.open_need_categories.join(', ') || 'None listed'}
                      </td>
                      <td className="vwhen" title={date(v.last_message_at)}>
                        {v.last_message_at
                          ? new Date(v.last_message_at).toLocaleString('en-GB', {
                              timeZone: 'Asia/Kolkata',
                              day: 'numeric',
                              month: 'short',
                              hour: '2-digit',
                              minute: '2-digit',
                            })
                          : 'No SMS'}
                      </td>
                    </tr>
                  ))}
                </Table>
              ))}
          </section>
          <section className="panel vmap" aria-label="Village map">
            <State q={graph} />
            {graph.data && (
              <Atlas
                network={graph.data}
                villages={places.data?.data}
                highlight={hover ? graph.data.nodes.filter((n) => n.village_id === hover).map((n) => n.id) : undefined}
                onPick={(p) => {
                  if (p.kind === 'node' && p.node.village_id) location.assign('/villages?id=' + p.node.village_id)
                }}
              />
            )}
            <p className="fine">Select a village on the map to open its record.</p>
          </section>
        </div>
      )}
    </div>
  )
}
