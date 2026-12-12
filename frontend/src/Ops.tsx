import { useMemo, useState, useRef, type FormEvent, type ReactNode } from 'react'
import { ArrowUpRight, Minus, Plus, RotateCcw, TriangleAlert } from 'lucide-react'
import { useApi, type S, State, api } from './api'
import './ops.css'

type Village = S['VillageSummary']
type ReportRow = S['ExtractedReport']
type Edge = S['RoadEdge']
type NodeRow = S['RoadNode']
const human = (s: string) => s.replaceAll('_', ' ')
const short = (name: string) => name.replace(/^Synthetic /, '')
const routeParam = (key: string) => new URLSearchParams(window.location.search).get(key)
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
function Badge({ value }: { value: string }) {
  return (
    <span className="tag ops-status" data-value={value}>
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
      {page.total ? Math.min(page.offset + 1, page.total) : 0}–
      {Math.min(page.offset + page.limit, page.total)} of {page.total}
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
function atlas(nodes: NodeRow[], edges: Edge[]) {
  if (!nodes.length) return []
  const lat = nodes.map((n) => n.latitude),
    lon = nodes.map((n) => n.longitude)
  const y0 = (Math.max(...lat) + Math.min(...lat)) / 2,
    x0 = (Math.max(...lon) + Math.min(...lon)) / 2
  const correction = Math.cos((y0 * Math.PI) / 180)
  const scale = Math.min(
    460 / Math.max(0.001, (Math.max(...lon) - Math.min(...lon)) * correction),
    382 / Math.max(0.001, Math.max(...lat) - Math.min(...lat)),
  )
  const points = nodes.map((n) => ({
    ...n,
    x: 360 + (n.longitude - x0) * correction * scale,
    y: 228 - (n.latitude - y0) * scale,
  }))
  // Prefer labels on the side with fewer road crossings.
  const indexed = new Map(points.map((p) => [p.id, p]))
  const segments = edges.flatMap((e) => {
    const a = indexed.get(e.from_node_id),
      b = indexed.get(e.to_node_id)
    return a && b ? [{ a, b }] : []
  })
  const taken = points.map((p) => ({ x: p.x, y: p.y, w: 10 }))
  return points.map((p) => {
    const label = short(p.name),
      w = label.length * 3.75 + 4
    const options = [0, -18, 18, -36, 36, -54, 54].flatMap((d) =>
      [1, -1].map((side) => ({ x: p.x + side * (w + 11), y: p.y + d, w })),
    )
    const clear = options.filter(
      (b) =>
        b.x - b.w > 4 &&
        b.x + b.w < 716 &&
        b.y > 12 &&
        b.y < 444 &&
        !taken.some((a) => Math.abs(b.x - a.x) < b.w + a.w && Math.abs(b.y - a.y) < 19),
    )
    function penalty(box: (typeof clear)[number]) {
      let cost = Math.abs(box.y - p.y)
      for (const { a, b } of segments) {
        const start = Math.min(a.y, b.y),
          end = Math.max(a.y, b.y)
        if (start > box.y + 8 || end < box.y - 8) continue
        if (start === end) {
          if (Math.max(a.x, b.x) >= box.x - box.w && Math.min(a.x, b.x) <= box.x + box.w) cost += 28
        } else {
          const x = a.x + ((b.x - a.x) * (Math.max(start, Math.min(end, box.y)) - a.y)) / (b.y - a.y)
          if (Math.abs(x - box.x) < box.w + 3) cost += 28
        }
      }
      return cost
    }
    const pos = clear.sort((a, b) => penalty(a) - penalty(b))[0]
    if (pos) taken.push(pos)
    return { ...p, pos, label }
  })
}
type NetworkProps = {
  network: S['RoadNetwork']
  selected?: string
  onSelect?: (id: string) => void
  onWarehouse?: (id: string) => void
  villages?: Village[]
}
export function Network({
  network: { nodes, edges },
  selected,
  onSelect,
  onWarehouse,
  villages,
}: NetworkProps) {
  const [pickState, savePick] = useState<{ id: string | null; selected?: string }>({ id: null })
  const focus = pickState.selected === selected ? pickState.id : null
  const setFocus = (id: string | null) => savePick({ id, selected })
  const [zoom, setZoom] = useState(1)
  const [hover, setHover] = useState<string | null>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const points = useMemo(() => atlas(nodes, edges), [nodes, edges])
  if (!nodes.length) return <Empty>No road nodes available. Road access is unknown.</Empty>
  const lookup = new Map(points.map((p) => [p.id, p]))
  const label = (e: Edge) =>
    (lookup.get(e.from_node_id)?.label ?? 'Unknown') +
    (e.bidirectional ? ' ↔ ' : ' → ') +
    (lookup.get(e.to_node_id)?.label ?? 'Unknown')
  const active = hover ?? focus ?? selected
  const node = lookup.get(active ?? '')
  const edge = edges.find((e) => e.id === active)
  const village = villages?.find((v) => v.id === node?.village_id)
  function pick(id: string) {
    if (lookup.has(id)) {
      setFocus(id)
      const wh = lookup.get(id)?.warehouse_id
      if (wh) onWarehouse?.(wh)
    } else {
      setFocus(onSelect ? null : id)
      onSelect?.(id)
    }
  }
  const interaction = (id: string, description: string) => ({
    tabIndex: 0,
    role: 'button',
    'aria-label': description,
    onMouseEnter: () => setHover(id),
    onMouseLeave: () => setHover(null),
    onFocus: () => setHover(id),
    onBlur: () => setHover(null),
    onClick: () => {
      setHover(null)
      pick(id)
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (['Enter', ' '].includes(e.key)) {
        e.preventDefault()
        pick(id)
      }
    },
  })
  return (
    <div className="ops-map">
      <div className="ops-row ops-key">
        <span>● Village</span>
        <span>◆ Warehouse</span>
        <span>+ Junction</span>
        <span>━ Open</span>
        <span>┄ Closed</span>
        <div>
          <button aria-label="Zoom out" disabled={zoom <= 1} onClick={() => setZoom(zoom - 0.5)}>
            <Minus size={16} />
          </button>
          <button
            aria-label="Reset view"
            onClick={() => {
              setZoom(1)
              sheet.current?.scrollTo(0, 0)
            }}
          >
            <RotateCcw size={15} />
          </button>
          <button aria-label="Zoom in" disabled={zoom >= 3} onClick={() => setZoom(zoom + 0.5)}>
            <Plus size={16} />
          </button>
        </div>
      </div>
      <small className="ops-pan">Scroll across the map to see all connections.</small>
      <div className="ops-sheet" ref={sheet} tabIndex={0} aria-label="Scrollable road network">
        <svg
          viewBox="0 0 720 456"
          width={zoom * 100 + '%'}
          style={{ minWidth: zoom * 590, maxWidth: zoom * 850, marginInline: 'auto' }}
          aria-label="Road network projected from node coordinates, north up"
        >
          <g className="ops-compass" transform="translate(35 45)">
            <path d="M0 -16 L7 6 L0 2 L-7 6Z" />
            <text y="23">N</text>
          </g>
          {edges.map((e) => {
            const a = lookup.get(e.from_node_id),
              b = lookup.get(e.to_node_id)
            if (!a || !b) return null
            const d = 'M' + a.x + ' ' + a.y + ' L' + b.x + ' ' + b.y
            return (
              <g
                key={e.id}
                {...interaction(e.id, label(e) + ' · ' + e.status)}
                className={'ops-road ' + e.status + (e.id === active ? ' chosen' : '')}
              >
                <title>
                  {label(e)} · {e.status} · {e.travel_time_min} min
                </title>
                <path d={d} stroke="transparent" strokeWidth={14} />
                <path d={d} className="ops-track" />
              </g>
            )
          })}
          {points.map((p) => (
            <g
              key={p.id}
              {...interaction(p.id, p.name + ' · ' + p.kind)}
              className={'ops-point ' + p.kind + (p.id === active ? ' chosen' : '')}
            >
              <title>{p.name}</title>
              <circle cx={p.x} cy={p.y} r={11} fill="currentColor" opacity=".16" />
              <g transform={'translate(' + p.x + ' ' + p.y + ')'}>
                {p.kind === 'warehouse' ? (
                  <path d="M0 -8L8 0L0 8L-8 0Z" />
                ) : p.kind === 'junction' ? (
                  <path d="M-7 -2H-2V-7H2V-2H7V2H2V7H-2V2H-7Z" />
                ) : (
                  <circle r="5" />
                )}
              </g>
              {p.pos && (
                <>
                  {p.pos.y !== p.y && (
                    <line
                      x1={p.x}
                      y1={p.y}
                      x2={p.pos.x + (p.pos.x > p.x ? -1 : 1) * p.pos.w}
                      y2={p.pos.y}
                      stroke="currentColor"
                      opacity=".65"
                    />
                  )}
                  <text x={p.pos.x} y={p.pos.y + 4}>
                    {p.label}
                  </text>
                </>
              )}
            </g>
          ))}
        </svg>
      </div>
      <div className="ops-row ops-inspect" role="status">
        {node ? (
          <>
            {node.village_id ? (
              <VillageLink v={{ id: node.village_id, name: node.name }} />
            ) : (
              <strong>{node.name}</strong>
            )}
            <Badge value={node.kind} /> {node.latitude}°, {node.longitude}°{' '}
            {village && (
              <>
                <Badge value={village.contact_status} />
                {village.verified_kit_demand} verified kits ·{' '}
                {village.reachable ? 'Reachable' : 'Unreachable'}
              </>
            )}
          </>
        ) : edge ? (
          <>
            <strong>{label(edge)}</strong>
            <Badge value={edge.status} />
            {edge.distance_km} km · {edge.travel_time_min} min
          </>
        ) : (
          <>Select a place or road to inspect it. Lines show connections only.</>
        )}
      </div>
      <details>
        <summary>
          Network tables · {nodes.length} nodes / {edges.length} roads
        </summary>
        <Table headers={['Location', 'Kind', 'Latitude', 'Longitude']}>
          {nodes.map((n) => (
            <tr key={n.id}>
              <td>
                {n.village_id ? (
                  <VillageLink v={{ id: n.village_id, name: n.name }} />
                ) : n.warehouse_id && onWarehouse ? (
                  <button onClick={() => pick(n.id)}>{n.name}</button>
                ) : (
                  n.name
                )}
              </td>
              <td>{n.kind}</td>
              <td>{n.latitude}</td>
              <td>{n.longitude}</td>
            </tr>
          ))}
        </Table>
        {!edges.length ? (
          <Empty>No roads recorded</Empty>
        ) : (
          <Table headers={['Connection', 'Status', 'Km', 'Minutes']}>
            {edges.map((e) => (
              <tr key={e.id}>
                <td>
                  <button onClick={() => pick(e.id)}>{label(e)}</button>
                </td>
                <td>
                  <Badge value={e.status} />
                </td>
                <td>{e.distance_km}</td>
                <td>{e.travel_time_min}</td>
              </tr>
            ))}
          </Table>
        )}
      </details>
    </div>
  )
}
function Stats({ items }: { items: [string, ReactNode][] }) {
  return (
    <div className="ops-stats">
      {items.map(([label, x]) => (
        <div key={label}>
          <span>{label}</span>
          <strong>{x}</strong>
        </div>
      ))}
    </div>
  )
}
function PlanCard({ run, id }: { run: S['AllocationRun']; id?: string }) {
  const row = run.village_coverage.find((v) => v.village_id === id)
  const feasible = ['optimal', 'feasible'].includes(run.solver_status)
  return (
    <div className="ops-plan">
      <div className="ops-row">
        <a className="ops-link" href={'/allocation?run=' + run.id}>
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
        <Stats
          items={[
            ['Allocated kits', row?.allocated_kits ?? run.total_allocated_kits],
            ['Unmet kits', row?.unmet_kits ?? run.unmet_demand_kits],
            [
              'Fairness gap · kits',
              row?.fairness_shortfall_kits ??
                run.village_coverage.reduce((sum, v) => sum + v.fairness_shortfall_kits, 0),
            ],
          ]}
        />
      )}
      <small>Snapshot · {date(run.created_at)}. Approval does not dispatch vehicles.</small>
    </div>
  )
}
function EventRows({ rows, compact = false }: { rows: S['AuditEvent'][]; compact?: boolean }) {
  if (!rows.length) return <Empty>No events match this view.</Empty>
  return (
    <div className="ops-events">
      {rows.map((a) => (
        <div key={a.id}>
          <div>
            <strong>{human(a.event_type)}</strong>
            <small>{date(a.created_at)}</small>
          </div>
          <div>
            {a.summary}
            <small>Actor label · {a.actor_label}</small>
          </div>
          {a.allocation_run_id ? (
            <a className="ops-link" href={'/allocation?run=' + a.allocation_run_id}>
              Plan {a.allocation_run_id.slice(-8)} ↗
            </a>
          ) : (
            !compact && (
              <small>
                {human(a.entity_type)} · {a.entity_id.slice(-8)}
              </small>
            )
          )}
        </div>
      ))}
    </div>
  )
}

export function Overview() {
  const summary = useApi<S['DashboardSummary']>('dashboard/summary', true)
  const d = summary.data
  return (
    <div className="ops">
      <State q={summary} />
      {d &&
        (d.disaster_event ? (
          <Active key={d.disaster_event.id} d={d} />
        ) : (
          <Empty>No active event. Dashboard measures are unavailable.</Empty>
        ))}
    </div>
  )
}
function Active({ d }: { d: S['DashboardSummary'] }) {
  const graph = useApi<S['RoadNetwork']>('road-network', true)
  const waiting = useApi<S['VerificationQueue']>('verification-queue?limit=1', true)
  const facilities = useApi<S['DashboardResources']>('dashboard/resources', true)
  const places = useApi<S['VillagePage']>('villages?limit=200', true)
  const stats = useApi<S['VillageStatistics']>('dashboard/village-statistics', true)
  const activity = useApi<S['AuditPage']>('dashboard/activity?limit=4', true)
  const integrations = useApi<S['IntegrationList']>('integrations')
  const latest = useApi<S['AllocationRunPage']>('allocation-runs?limit=1', true)
  const approved = useApi<S['AllocationRun']>(
    d.latest_allocation_run_id && d.latest_allocation_run_id !== latest.data?.data[0]?.id
      ? 'allocation-runs/' + d.latest_allocation_run_id
      : null,
    true,
  )
  return (
    <>
      <div className="ops-row">
        <Badge value={d.disaster_event!.data_origin} />
        <strong>{d.disaster_event!.name}</strong>
        <small>Snapshot · {date(d.generated_at)}</small>
      </div>
      <Stats
        items={[
          ['Verified demand · kits', d.verified_kit_demand],
          ['Stock · kits', d.available_kits],
          ['Available vehicles', d.available_vehicles],
          ['Fleet capacity · kits', facilities.data?.vehicle_capacity_kits_total ?? '—'],
          ['Messages received', d.messages_received],
        ]}
      />
      <State q={facilities} />
      <div className="ops-layout">
        <div className="panel">
          <div className="ops-row">
            <h2>Road access</h2>
            <a className="ops-link" href="/roads">
              Disruptions ↗
            </a>
          </div>
          <State q={graph} />
          <State q={places} />
          {graph.data && <Network network={graph.data} villages={places.data?.data} />}
          <State q={stats} />
          {stats.data && (
            <p>
              {stats.data.village_count} villages · {stats.data.verified_need_village_count} with verified
              needs · {stats.data.verified_no_need_village_count} verified without needs
            </p>
          )}
        </div>
        <div className="ops-stack">
          <div className="panel">
            <h2>Review desk</h2>
            <a className="ops-list" href="/verification">
              Reports to review <strong>{d.reports_needs_review}</strong>
            </a>
            <a className="ops-list" href="/verification?status=extraction_failed">
              Failed extractions <strong>{d.reports_extraction_failed}</strong>
            </a>
            <a className="ops-list" href="/verification?tab=duplicates">
              Possible duplicates <strong>{d.duplicate_candidates_open}</strong>
            </a>
            <a className="ops-list" href="/verification?tab=contacts">
              Check contact · incl. stale <strong>{waiting.data?.page.total ?? '—'}</strong>
            </a>
            <State q={waiting} />
            <p>Silence calls for a contact check. It adds no demand.</p>
          </div>
          <div className="panel">
            <h2>Latest solve</h2>
            <State q={latest} />
            {latest.data &&
              (latest.data.data[0] ? (
                <PlanCard run={latest.data.data[0]} />
              ) : (
                <Empty>No allocation runs yet.</Empty>
              ))}
            {!d.latest_allocation_run_id ? (
              <p>No approved operational plan.</p>
            ) : (
              d.latest_allocation_run_id !== latest.data?.data[0]?.id && (
                <>
                  <h3>Last approved operational plan</h3>
                  <State q={approved} />
                  {approved.data && <PlanCard run={approved.data} />}
                </>
              )
            )}
            <a className="ops-link" href="/allocation">
              Allocation workspace ↗
            </a>
          </div>
        </div>
      </div>
      <div className="ops-layout">
        <section className="panel">
          <h2>Recent decisions & activity</h2>
          <State q={activity} />
          {activity.data && <EventRows rows={activity.data.data} compact />}
          <a className="ops-link" href="/audit">
            Full audit trail ↗
          </a>
        </section>
        <section className="panel">
          <h2>Service availability</h2>
          <State q={integrations} />
          {integrations.data?.data.map((i) => (
            <details key={i.name}>
              <summary>
                {human(i.name)} <Badge value={i.state} />
              </summary>
              <p>{i.detail}</p>
            </details>
          ))}
          {integrations.data && !integrations.data.data.length && (
            <Empty>No integration status available.</Empty>
          )}
        </section>
      </div>
    </>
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
  return (
    <div className="ops">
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
      {error && <p role="alert">{error}</p>}
      <section className="panel">
        <div className="ops-row">
          <h2>Decision history {events.data && '· ' + events.data.page.total}</h2>
          <button onClick={events.refresh}>Refresh</button>
        </div>
        <p>
          Actor labels are supplied by operators using a shared credential. All results use Indian Standard
          Time.
        </p>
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
      const res = await api<S['SimulationResponse']>(
        'messages/simulations',
        'POST',
        request,
        previous.current.key,
      )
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
            Creates a persistent simulator record in {event.data.data.name}. This uses the structured parser
            and sends no cellular SMS. Enter synthetic content only.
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
  return (
    <div className="ops">
      <Simulator />
      <div className="panel">
        <div className="ops-fields">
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
        <p>
          Private SMS text is hidden. Open a report for authorised review. Provider messages reflect stored
          webhooks only.
        </p>
        <State q={messages} />
        <State q={reports} />
        <State q={places} />
        {rows &&
          (!rows.length ? (
            <Empty>No matching messages on this page.</Empty>
          ) : (
            <Table headers={['Received', 'Source', 'Village', 'Extraction', 'Review', 'Report']}>
              {rows.map((m) => {
                const r = reports.data?.data.find((v) => v.id === m.extracted_report_id)
                const v = places.data?.data.find((v) => v.id === r?.village_id)
                return (
                  <tr key={m.id}>
                    <td>
                      {date(m.received_at)}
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
      </div>
    </div>
  )
}
function ReportSummary({ r, places }: { r: ReportRow; places: Village[] }) {
  const village = places.find((v) => v.id === r.village_id)
  return (
    <>
      <div className="ops-row">
        <Badge value={r.status} />
        {village ? (
          <VillageLink v={village} />
        ) : r.village_id ? (
          'Village details unavailable'
        ) : (
          'Village unresolved'
        )}
      </div>
      <Message id={r.incoming_message_id} />
      <div>
        <strong>{method(r)}</strong>
        <p>{r.evidence_summary || 'No evidence summary available.'}</p>
      </div>
      {r.extraction_error && <div className="ops-error">{r.extraction_error}</div>}
      <div className="ops-row">
        Safety <Badge value={r.safety_status} /> Urgency <Badge value={r.urgency} /> Confidence{' '}
        <Badge value={r.confidence} />
      </div>
      <Stats
        items={[
          ['Reported kits', r.status === 'extraction_failed' ? '—' : r.reported_kit_quantity],
          ['Verified kits', r.verified_kit_quantity ?? '—'],
        ]}
      />
      {r.needs.map((n, i) => (
        <div key={i}>
          <strong>
            {human(n.category)} · {n.quantity}
          </strong>{' '}
          · {n.urgency} urgency · {n.confidence} confidence
          <small>{n.evidence ? 'Evidence · ' + n.evidence : 'No evidence recorded for this need.'}</small>
        </div>
      ))}
      {!r.needs.length && <small>No supporting need excerpts available.</small>}
      {r.incident_id && <small>Incident · {r.incident_id}</small>}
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
      <input
        required
        name="reviewer_label"
        maxLength={80}
        pattern=".*\S.*"
        placeholder="Recorded in the audit trail"
      />
    </label>
  )
}
function ReviewForm({
  r,
  places,
  onSave,
}: {
  r: ReportRow
  places: Village[]
  onSave: (report: ReportRow) => void
}) {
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
          <select
            value={reject ? 'reject' : 'verify'}
            onChange={(e) => setReject(e.target.value === 'reject')}
          >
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
                            i === j ? { ...a, category: e.target.value as S['NonKitCategory'] } : a,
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
                        setNeeds(
                          needs.map((a, j) => (i === j ? { ...a, quantity: e.target.valueAsNumber } : a)),
                        )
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
                            i === j ? { ...a, urgency: e.target.value as S['Urgency'] } : a,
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
function ReportDetail({ id, places }: { id: string; places: Village[] }) {
  const q = useApi<ReportRow>('extracted-reports/' + encodeURIComponent(id))
  const [saved, setSaved] = useState<ReportRow>()
  const r = saved ?? q.data
  return (
    <>
      <div className="ops-row">
        <a className="ops-link" href="/verification">
          ← Back to queue
        </a>
        <a className="ops-link" href="/inbox">
          SMS inbox ↗
        </a>
      </div>
      <State q={q} />
      {saved && (
        <div className="panel" role="status">
          Decision recorded · {saved.status} ·{' '}
          <a className="ops-link" href="/verification?tab=duplicates">
            Check duplicate suggestions ↗
          </a>
        </div>
      )}
      {r && (
        <div className="ops-pair">
          <section className="panel ops-stack">
            <h2>Report {id.slice(-8)}</h2>
            <ReportSummary r={r} places={places} />
          </section>
          {r.status !== 'rejected' && (
            <ReviewForm key={r.updated_at} r={r} places={places} onSave={setSaved} />
          )}
        </div>
      )}
    </>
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
        same
          ? 'Link as one incident and keep only the maximum verified kit count?'
          : 'Keep both reports separate?',
      )
    )
      return
    setError('')
    setBusy(true)
    try {
      const fresh = await Promise.all(
        [a.data, b.data].map((r) => api<ReportRow>('extracted-reports/' + r.id)),
      )
      if (fresh[0].updated_at !== a.data.updated_at || fresh[1].updated_at !== b.data.updated_at)
        throw new Error('Reports have changed. Reload and compare again.')
      const result = await api<S['DuplicateCandidate']>(
        'duplicate-candidates/' + c.id + '/decisions',
        'POST',
        request,
      )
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
            Confirm only when both describe the same incident. Linking keeps the maximum verified quantity.
            Distinct reports retain separate quantities.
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
  const q = useApi<S['DuplicatePage']>(
    'duplicate-candidates?limit=25&offset=' + offset + '&status=' + status,
    true,
  )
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
                {open === c.id ? '−' : '+'} {c.report_a_id.slice(-8)} / {c.report_b_id.slice(-8)} · score{' '}
                {c.score} <Badge value={c.status} /> {c.reviewer_label && 'Reviewer · ' + c.reviewer_label}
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
        Silence adds no relief demand. Check villages with missing or stale contact. This score ranks
        follow-up calls only.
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
    <Table
      headers={[
        'Report',
        'Village',
        'Status',
        'Safety',
        'Urgency',
        'Reported kits',
        'Verified kits',
        'Confidence',
      ]}
    >
      {reports.map((r) => {
        const v = places.find((v) => v.id === r.village_id)
        return (
          <tr key={r.id}>
            <td>
              <ReportLink id={r.id} />
              <small>{date(r.created_at)}</small>
            </td>
            <td>{v ? <VillageLink v={v} /> : r.village_id ? 'Unavailable' : 'Unresolved'}</td>
            <td>
              <Badge value={r.status} />
            </td>
            <td>
              <Badge value={r.safety_status} />
            </td>
            <td>
              <Badge value={r.urgency} />
            </td>
            <td>{r.status === 'extraction_failed' ? '—' : r.reported_kit_quantity}</td>
            <td>{r.verified_kit_quantity ?? '—'}</td>
            <td>{r.confidence}</td>
          </tr>
        )
      })}
    </Table>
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
      <div className="ops-row">
        <h2>Report review</h2>
        <label>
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
      </div>
      <p>
        Review uncertain fields manually. Failed extractions appear separately under “extraction failed”.
        Inspect verified reports to correct quantities.
      </p>
      <State q={reports} />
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
  return (
    <div className="ops">
      <State q={places} />
      {id ? (
        places.data && <ReportDetail id={id} places={places.data.data} />
      ) : (
        <>
          <div className="ops-row">
            {['reports', 'duplicates', 'contacts'].map((t) => (
              <a
                key={t}
                className={'btn ' + (tab === t ? 'primary' : '')}
                aria-current={tab === t ? 'page' : undefined}
                href={'/verification?tab=' + t}
              >
                {t[0].toUpperCase() + t.slice(1)}
              </a>
            ))}
          </div>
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
            {v.contact_status === 'verification_required' && (
              <p>Contact needs verification. Silence adds no demand.</p>
            )}
            <Stats
              items={[
                ['Reported kits', v.reported_kit_demand],
                ['Verified kits', v.verified_kit_demand],
                ['Open incidents', v.active_incident_count],
              ]}
            />
          </section>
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
            <p>
              Linked reports share an incident. Verified demand uses the maximum verified quantity per
              incident.
            </p>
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
        <section className="panel">
          <div className="ops-fields">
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
          <p>
            Zero verified kits can mean there is no verified report. Check contact before interpreting demand.
          </p>
          <State q={places} />
          {rows &&
            (!rows.length ? (
              <Empty>No matching villages.</Empty>
            ) : (
              <Table
                headers={[
                  'Village',
                  'Contact',
                  'Reported kits',
                  'Verified kits',
                  'Other needs',
                  'Access',
                  'Last SMS',
                ]}
              >
                {rows.map((v) => (
                  <tr key={v.id}>
                    <td>
                      <VillageLink v={v} />
                      <small>{v.district}</small>
                    </td>
                    <td>
                      <Badge value={v.contact_status} />
                    </td>
                    <td>{v.reported_kit_demand}</td>
                    <td>{v.verified_kit_demand}</td>
                    <td>{v.open_need_categories.join(', ') || 'None listed'}</td>
                    <td>
                      <Badge value={v.reachable ? 'reachable' : 'unreachable'} />
                    </td>
                    <td>{date(v.last_message_at)}</td>
                  </tr>
                ))}
              </Table>
            ))}
        </section>
      )}
    </div>
  )
}
