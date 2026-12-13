import { useState } from 'react'
import type { S } from '../api'

type Run = S['AllocationRun']
const short = (n: string) => n.replace(/^Synthetic /, '')

/**
 * Warehouse → village flow of a solved run, drawn from its vehicle_trips. Band thickness is the
 * kit count; unmet demand is drawn as a hatched stub on the village side. Nothing is inferred
 * beyond the run's own trips and coverage rows.
 */
export function Flow({ run }: { run: Run }) {
  const [hover, setHover] = useState<string | null>(null)
  const W = 600,
    gap = 10,
    top = 24
  const trips = run.vehicle_trips.filter((t) => t.kits > 0)
  const villages = run.village_coverage.filter((v) => v.verified_demand_kits > 0)
  const houses = run.warehouse_allocations
  const leftTotal = houses.reduce((n, w) => n + Math.max(w.kits_shipped, 0), 0)
  const rightTotal = villages.reduce((n, v) => n + v.verified_demand_kits, 0)
  const rows = Math.max(houses.length, villages.length)
  const H = Math.max(260, rows * 34 + 60)
  const unit = Math.min((H - top * 2 - gap * (villages.length - 1)) / Math.max(1, rightTotal), (H - top * 2 - gap * (houses.length - 1)) / Math.max(1, leftTotal || 1))
  const L = 150,
    R = W - 190,
    nodeW = 10

  // node stacks
  let y = top
  const left = new Map(
    houses.map((w) => {
      const h = Math.max(2, w.kits_shipped * unit)
      const n = { y, h, name: w.warehouse_name, id: w.warehouse_id, kits: w.kits_shipped, stock: w.inventory_kits }
      y += h + gap
      return [w.warehouse_id, n]
    }),
  )
  y = top
  const right = new Map(
    villages.map((v) => {
      const h = Math.max(2, v.verified_demand_kits * unit)
      const n = { y, h, v }
      y += h + gap
      return [v.village_id, n]
    }),
  )
  const outOff = new Map<string, number>(),
    inOff = new Map<string, number>()
  const bands = trips.flatMap((t) => {
    const a = left.get(t.warehouse_id),
      b = right.get(t.village_id)
    if (!a || !b) return []
    const h = t.kits * unit
    const y0 = a.y + (outOff.get(t.warehouse_id) ?? 0),
      y1 = b.y + (inOff.get(t.village_id) ?? 0)
    outOff.set(t.warehouse_id, (outOff.get(t.warehouse_id) ?? 0) + h)
    inOff.set(t.village_id, (inOff.get(t.village_id) ?? 0) + h)
    const x0 = L + nodeW,
      x1 = R,
      mx = (x0 + x1) / 2
    const d = `M${x0} ${y0}C${mx} ${y0} ${mx} ${y1} ${x1} ${y1}L${x1} ${y1 + h}C${mx} ${y1 + h} ${mx} ${y0 + h} ${x0} ${y0 + h}Z`
    return [{ key: t.warehouse_id + t.village_id, d, t, w: a.name, v: b.v.village_name }]
  })
  if (!trips.length && !villages.length) return <p className="ops-empty">No trips or verified demand in this run.</p>
  const active = (k: string, wid: string, vid: string) => !hover || hover === k || hover === wid || hover === vid
  return (
    <figure className="flow">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Kits per warehouse to village trip, and unmet demand per village">
        <defs>
          <pattern id="flow-hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="5" stroke="#e7796d" strokeWidth="1.6" />
          </pattern>
          <linearGradient id="flow-g" x1="0" x2="1">
            <stop offset="0" stopColor="#f0a35b" stopOpacity=".55" />
            <stop offset="1" stopColor="#65d9c6" stopOpacity=".55" />
          </linearGradient>
        </defs>
        <text x={2} y={12} className="flow-h">
          Warehouses · kits
        </text>
        <text x={W - 2} y={12} className="flow-h" textAnchor="end">
          Villages · allocated / demand
        </text>
        {bands.map((b, i) => (
          <path
            key={b.key}
            d={b.d}
            className={'flow-band' + (active(b.key, b.t.warehouse_id, b.t.village_id) ? '' : ' dim')}
            style={{ animationDelay: i * 0.05 + 's' }}
            onPointerEnter={() => setHover(b.key)}
            onPointerLeave={() => setHover(null)}
          >
            <title>
              {b.w} → {b.v}: {b.t.kits} kits in {b.t.trips} trip{b.t.trips === 1 ? '' : 's'} · {b.t.travel_time_min} min
            </title>
          </path>
        ))}
        {[...left.values()].map((n) => (
          <g
            key={n.id}
            onPointerEnter={() => setHover(n.id)}
            onPointerLeave={() => setHover(null)}
            className={active(n.id, n.id, '') ? '' : 'dim'}
          >
            <rect x={L} y={n.y} width={nodeW} height={n.h} rx="2" className="flow-w" />
            <text x={L - 8} y={n.y + n.h / 2 + 4} textAnchor="end" className="flow-l">
              {short(n.name)} <tspan className="flow-n">{n.kits}</tspan>
              <tspan className="flow-s"> / {n.stock}</tspan>
            </text>
          </g>
        ))}
        {[...right.values()].map(({ y, h, v }) => {
          const ah = v.allocated_kits * unit
          return (
            <g
              key={v.village_id}
              onPointerEnter={() => setHover(v.village_id)}
              onPointerLeave={() => setHover(null)}
              className={active(v.village_id, '', v.village_id) ? '' : 'dim'}
            >
              <rect x={R} y={y} width={nodeW} height={Math.max(ah, 0)} className="flow-v" />
              {v.unmet_kits > 0 && (
                <rect x={R} y={y + ah} width={nodeW} height={h - ah} fill="url(#flow-hatch)" className="flow-u" />
              )}
              <text x={R + nodeW + 8} y={y + h / 2 + 4} className="flow-l">
                {short(v.village_name)} <tspan className="flow-n">{v.allocated_kits}</tspan>
                <tspan className="flow-s"> / {v.verified_demand_kits}</tspan>
                {v.urgency === 'critical' && <tspan className="flow-c"> critical</tspan>}
                {!v.reachable && <tspan className="flow-c"> no open path</tspan>}
              </text>
            </g>
          )
        })}
      </svg>
      <figcaption>
        Band thickness = kits on that warehouse-to-village trip. <span className="hatch-key" /> Hatched = unmet demand.
        Hover a band, warehouse or village to isolate it.
      </figcaption>
    </figure>
  )
}
