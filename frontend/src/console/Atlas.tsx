import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Layers, Minus, Mountain, Network as NetworkIcon, Plus, RotateCcw } from 'lucide-react'
import type { S } from '../api'
import { tripPaths, type TripPath } from './paths'

type Village = S['VillageSummary']
type Run = S['AllocationRun']
type NodeRow = S['RoadNode']
type Edge = S['RoadEdge']
export type Pick = { kind: 'node'; id: string; node: NodeRow } | { kind: 'edge'; id: string; edge: Edge }

const PAD = 64
export const short = (n: string) => n.replace(/^Synthetic /, '')
const KM_PER_DEG = 111.32

type Point = NodeRow & { x: number; y: number; label: string; lx: number; ly: number; anchor: 'start' | 'end'; hidden?: boolean }

/** Equirectangular projection of the recorded node coordinates, north up, with cos(latitude) correction. */
function project(nodes: NodeRow[], W: number, H: number) {
  const lat = nodes.map((n) => n.latitude),
    lon = nodes.map((n) => n.longitude)
  const [la0, la1, lo0, lo1] = [Math.min(...lat), Math.max(...lat), Math.min(...lon), Math.max(...lon)]
  const midLat = (la0 + la1) / 2
  const c = Math.cos((midLat * Math.PI) / 180)
  const s = Math.min((W - PAD * 2) / Math.max(1e-3, (lo1 - lo0) * c), (H - PAD * 2) / Math.max(1e-3, la1 - la0))
  const cx = (lo0 + lo1) / 2,
    cy = midLat
  const x = (lon: number) => W / 2 + (lon - cx) * c * s
  const y = (lat: number) => H / 2 - (lat - cy) * s
  return {
    x,
    y,
    s,
    c,
    bounds: { la0, la1, lo0, lo1 },
    inv: (px: number, py: number) => [cx + (px - W / 2) / (c * s), cy - (py - H / 2) / s],
  }
}

export function placeLabels(
  points: Omit<Point, 'lx' | 'ly' | 'anchor'>[],
  segs: [number, number, number, number][],
  W: number,
  H: number,
): Point[] {
  const boxes: { x0: number; y0: number; x1: number; y1: number }[] = points.map((p) => ({
    x0: p.x - 9,
    y0: p.y - 9,
    x1: p.x + 9,
    y1: p.y + 9,
  }))
  const hit = (b: (typeof boxes)[number]) => boxes.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0)
  const crossings = (b: (typeof boxes)[number]) =>
    segs.reduce((n, [x0, y0, x1, y1]) => {
      // sample the segment; cheap and adequate for a few dozen roads
      for (let t = 0.1; t < 1; t += 0.2) {
        const x = x0 + (x1 - x0) * t,
          y = y0 + (y1 - y0) * t
        if (x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1) return n + 1
      }
      return n
    }, 0)
  return points.map((p) => {
    const w = p.label.length * 7.2 + 10,
      h = 15
    const options: [number, number, 'start' | 'end'][] = [
      [12, 4, 'start'],
      [-12, 4, 'end'],
      [12, -12, 'start'],
      [-12, -12, 'end'],
      [12, 19, 'start'],
      [-12, 19, 'end'],
      [12, -26, 'start'],
      [-12, 33, 'end'],
    ]
    let best: { o: (typeof options)[number]; b: (typeof boxes)[number]; cost: number } | null = null
    for (const [i, o] of options.entries()) {
      const x0 = o[2] === 'start' ? p.x + o[0] : p.x + o[0] - w
      const b = { x0, y0: p.y + o[1] - 11, x1: x0 + w, y1: p.y + o[1] - 11 + h }
      if (b.x0 < 4 || b.x1 > W - 4 || b.y0 < 4 || b.y1 > H - 4) continue
      const cost = (hit(b) ? 1000 : 0) + crossings(b) * 12 + i * 2
      if (!best || cost < best.cost) best = { o, b, cost }
    }
    const o = best?.o ?? options[0]
    const hidden = !best || best.cost >= 1000
    if (best && !hidden) boxes.push(best.b)
    return { ...p, lx: p.x + o[0], ly: p.y + o[1], anchor: o[2], hidden }
  })
}

function niceStep(span: number) {
  const steps = [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1]
  return steps.find((s) => span / s <= 6) ?? 1
}

type Layer = 'roads' | 'routes' | 'villages' | 'warehouses' | 'labels'
const layerNames: Record<Layer, string> = {
  roads: 'Roads',
  routes: 'Planned routes',
  villages: 'Villages',
  warehouses: 'Warehouses',
  labels: 'Labels',
}

export type AtlasProps = {
  network: S['RoadNetwork']
  villages?: Village[]
  run?: Run | null
  ghost?: Run | null
  selected?: string | null
  highlight?: string[]
  onPick?: (p: Pick) => void
  className?: string
  overlay?: ReactNode
  inspector?: boolean
  tables?: boolean
  label?: string
  /** Draw road status as recorded in the run's input snapshot (shows a simulated closure on its plan). */
  snapshotRoads?: boolean
  /** Maps sharing a sync key follow each other's camera (terrain view). */
  sync?: string
  chrome?: ReactNode
  /** Terrain map: content for the popup anchored to the clicked marker (defaults to built-in details). */
  popup?: ReactNode
  /** Terrain map: called when the operator dismisses the selection (empty-map click, close, Escape). */
  onClear?: () => void
}

export function NetworkAtlas({
  network,
  villages,
  run,
  ghost,
  selected,
  highlight,
  onPick,
  className = '',
  overlay,
  inspector = false,
  tables = false,
  snapshotRoads = false,
  label = 'Road network projected from recorded node coordinates, north up',
  chrome,
}: AtlasProps) {
  const { nodes } = network
  const edges = useMemo(() => {
    if (!snapshotRoads || !run) return network.edges
    const snap = new Map(run.input_snapshot.edges.map((e) => [e.edge_id, e.status]))
    return network.edges.map((e) => (snap.has(e.id) ? { ...e, status: snap.get(e.id)! } : e))
  }, [network.edges, run, snapshotRoads])
  const fill = className.includes('fill')
  const [dims, setDims] = useState({ W: 1000, H: 640 })
  const { W, H } = dims
  const [view, setView] = useState({ k: 1, x: 0, y: 0 })
  const [hover, setHover] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [layersOpen, setLayersOpen] = useState(false)
  const [layers, setLayers] = useState<Record<Layer, boolean>>({
    roads: true,
    routes: true,
    villages: true,
    warehouses: true,
    labels: true,
  })
  const [hint, setHint] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const layersRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null)

  // One drawing unit is one CSS pixel, so labels and markers keep their size at any panel width.
  // Phone layouts reserve extra height for touch controls and the legend.
  // Use that actual height for the SVG and pointer positions, as in fill mode.
  useEffect(() => {
    if (!box.current) return
    const el = box.current
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect()
      if (r.width < 50) return
      const w = Math.round(r.width),
        h = Math.round((fill || matchMedia('(max-width: 760px)').matches) && r.height > 50 ? r.height : r.width * 0.64)
      setDims((d) => (Math.abs(d.W - w) > 2 || Math.abs(d.H - h) > 2 ? { W: w, H: h } : d))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [fill])
  useEffect(() => {
    if (!focus && !layersOpen) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (layersOpen) setLayersOpen(false)
      else {
        setFocus(null)
        setHover(null)
      }
    }
    const down = (e: PointerEvent) => {
      const t = e.target
      if (!(t instanceof Element)) return
      if (layersOpen && !layersRef.current?.contains(t)) setLayersOpen(false)
      if (focus && !t.closest('.atlas-node, .atlas-road, .map-pop, .map-dock')) setFocus(null)
    }
    addEventListener('keydown', key)
    addEventListener('pointerdown', down, true)
    return () => {
      removeEventListener('keydown', key)
      removeEventListener('pointerdown', down, true)
    }
  }, [focus, layersOpen])
  const geo = useMemo(() => (nodes.length ? project(nodes, W, H) : null), [nodes, W, H])
  const points = useMemo(() => {
    if (!geo) return []
    const raw = nodes
      .map((n) => ({ ...n, x: geo.x(n.longitude), y: geo.y(n.latitude), label: short(n.name) }))
      .sort((a, b) => Number(b.kind === 'warehouse') - Number(a.kind === 'warehouse'))
    const at = new Map(raw.map((p) => [p.id, p]))
    const segs = edges.flatMap((e) => {
      const a = at.get(e.from_node_id),
        b = at.get(e.to_node_id)
      return a && b ? [[a.x, a.y, b.x, b.y] as [number, number, number, number]] : []
    })
    return placeLabels(raw, segs, W, H)
  }, [geo, nodes, edges, W, H])
  const at = useMemo(() => new Map(points.map((p) => [p.id, p])), [points])
  const paths = useMemo(() => (run ? tripPaths(run) : []), [run])
  const ghostPaths = useMemo(() => (ghost ? tripPaths(ghost) : []), [ghost])
  const villageBy = useMemo(() => new Map((villages ?? []).map((v) => [v.id, v])), [villages])
  const coverage = useMemo(() => new Map((run?.village_coverage ?? []).map((v) => [v.village_id, v])), [run])

  // A wheel over the map scrolls the page unless Ctrl or Cmd is held, so the map never traps scrolling.
  useEffect(() => {
    const el = box.current
    if (!el) return
    let t = 0
    function wheel(e: WheelEvent) {
      if (!(e.ctrlKey || e.metaKey)) {
        setHint(true)
        clearTimeout(t)
        t = window.setTimeout(() => setHint(false), 1200)
        return
      }
      e.preventDefault()
      const r = el!.getBoundingClientRect()
      const s = Math.min(r.width / W, r.height / H)
      const ox = (r.width - W * s) / 2,
        oy = (r.height - H * s) / 2
      const px = (e.clientX - r.left - ox) / s,
        py = (e.clientY - r.top - oy) / s
      setView((v) => {
        const k = Math.max(1, Math.min(5, v.k * Math.exp(-e.deltaY * 0.0022)))
        return clamp({ k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k })
      })
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', wheel)
      clearTimeout(t)
    }
  }, [W, H])

  if (!geo || !nodes.length) return <p className="ops-empty">No road nodes available. Road access is unknown.</p>

  function clamp(v: { k: number; x: number; y: number }) {
    const m = 120
    return {
      k: v.k,
      x: Math.min(m, Math.max(W - W * v.k - m, v.x)),
      y: Math.min(m, Math.max(H - H * v.k - m, v.y)),
    }
  }
  function zoom(f: number) {
    setView((v) => {
      const k = Math.max(1, Math.min(5, v.k * f))
      return clamp({ k, x: W / 2 - ((W / 2 - v.x) * k) / v.k, y: H / 2 - ((H / 2 - v.y) * k) / v.k })
    })
  }
  const k = view.k
  const active = hover ?? focus ?? selected ?? null
  const edgeName = (e: Edge) =>
    (at.get(e.from_node_id)?.label ?? '?') + (e.bidirectional ? ' ↔ ' : ' → ') + (at.get(e.to_node_id)?.label ?? '?')
  function pick(p: Pick) {
    setFocus(p.id)
    onPick?.(p)
  }
  const interactive = (id: string, desc: string, p: () => Pick) => ({
    tabIndex: 0,
    role: 'button',
    'aria-label': desc,
    onPointerEnter: () => setHover(id),
    onPointerLeave: () => setHover(null),
    onFocus: () => setHover(id),
    onBlur: () => setHover(null),
    onClick: (e: React.MouseEvent) => {
      if (drag.current?.moved) return
      e.stopPropagation()
      pick(p())
    },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        pick(p())
      }
    },
  })

  // Graticule and scale bar from the projection, so the frame states real coordinates.
  const { la0, la1, lo0, lo1 } = geo.bounds
  const [gLo0, gLa1] = geo.inv(0, 0),
    [gLo1, gLa0] = geo.inv(W, H)
  const step = niceStep(Math.max(la1 - la0, lo1 - lo0))
  const lons: number[] = [],
    lats: number[] = []
  for (let v = Math.ceil(gLo0 / step) * step; v <= gLo1; v += step) lons.push(+v.toFixed(4))
  for (let v = Math.ceil(gLa0 / step) * step; v <= gLa1; v += step) lats.push(+v.toFixed(4))
  const pxPerKm = (geo.s * k) / KM_PER_DEG
  const kmOpts = [1, 2, 5, 10, 20, 25, 50, 100]
  const km = kmOpts.find((d) => d * pxPerKm >= 70) ?? 100

  const maxKits = Math.max(1, ...paths.map((p) => p.kits))
  const routeD = (p: TripPath) =>
    p.nodes
      .map((id, i) => {
        const q = at.get(id)
        return q ? (i ? 'L' : 'M') + q.x.toFixed(1) + ' ' + q.y.toFixed(1) : ''
      })
      .join(' ')
  const routeEdges = new Set(paths.flatMap((p) => p.edges))
  const hl = new Set(highlight ?? [])

  const tipId = hover ?? focus
  const hovered = tipId ? at.get(tipId) : undefined
  const hoveredEdge = tipId && !hovered ? edges.find((e) => e.id === tipId) : undefined
  const tipVillage = hovered?.village_id ? villageBy.get(hovered.village_id) : undefined
  const tipCover = hovered?.village_id ? coverage.get(hovered.village_id) : undefined

  return (
    <div className={'atlas ' + className}>
      <div
        className={'atlas-stage' + (drag.current ? ' dragging' : '')}
        ref={box}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          drag.current = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false }
        }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || view.k === 1) return
          const r = box.current!.getBoundingClientRect()
          const s = Math.min(r.width / W, r.height / H)
          const dx = (e.clientX - d.x) / s,
            dy = (e.clientY - d.y) / s
          if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true
          if (d.moved) setView((v) => clamp({ k: v.k, x: d.vx + dx, y: d.vy + dy }))
        }}
        onPointerUp={() => {
          window.setTimeout(() => (drag.current = null), 0)
        }}
        onPointerLeave={() => (drag.current = null)}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" aria-label={label} role="group">
          <defs>
            <radialGradient id="atlas-vignette" cx="50%" cy="45%" r="70%">
              <stop offset="0" stopColor="#0f1d29" />
              <stop offset="1" stopColor="#070d13" />
            </radialGradient>
            <pattern id="atlas-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" stroke="#e7796d" strokeWidth="1.4" opacity=".55" />
            </pattern>
          </defs>
          <rect width={W} height={H} fill="url(#atlas-vignette)" />
          <g transform={`translate(${view.x} ${view.y}) scale(${k})`}>
            <g className="atlas-grid">
              {lons.map((v) => (
                <line key={'o' + v} x1={geo.x(v)} x2={geo.x(v)} y1={-H} y2={H * 2} />
              ))}
              {lats.map((v) => (
                <line key={'a' + v} y1={geo.y(v)} y2={geo.y(v)} x1={-W} x2={W * 2} />
              ))}
            </g>
            {layers.roads &&
              edges.map((e) => {
                const a = at.get(e.from_node_id),
                  b = at.get(e.to_node_id)
                if (!a || !b) return null
                const d = `M${a.x} ${a.y}L${b.x} ${b.y}`
                const mx = (a.x + b.x) / 2,
                  my = (a.y + b.y) / 2
                return (
                  <g
                    key={e.id}
                    className={
                      'atlas-road ' +
                      e.status +
                      (e.id === active ? ' on' : '') +
                      (routeEdges.has(e.id) && layers.routes ? ' used' : '') +
                      (hl.has(e.id) ? ' hl' : '')
                    }
                    {...interactive(e.id, edgeName(e) + ' · ' + e.status, () => ({ kind: 'edge', id: e.id, edge: e }))}
                  >
                    <path d={d} className="hit" />
                    <path d={d} className="line" />
                    {e.status === 'closed' && (
                      <g transform={`translate(${mx} ${my}) scale(${1 / k})`} className="cut">
                        <circle r="8" />
                        <path d="M-3.5 -3.5L3.5 3.5M3.5 -3.5L-3.5 3.5" />
                      </g>
                    )}
                  </g>
                )
              })}
            {layers.routes && ghostPaths.map((p) => <path key={'g' + p.key} d={routeD(p)} className="atlas-ghost" />)}
            {layers.routes &&
              paths.map((p, i) => (
                <g key={(run?.id ?? '') + p.key} className="atlas-route" style={{ ['--i' as string]: i }}>
                  <path
                    d={routeD(p)}
                    pathLength={1}
                    className="draw"
                    style={{ strokeWidth: 2 + (p.kits / maxKits) * 4 }}
                  />
                  <path d={routeD(p)} pathLength={1} className="flow" />
                </g>
              ))}
            {points.map((p) => {
              const show =
                p.kind === 'village' ? layers.villages : p.kind === 'warehouse' ? layers.warehouses : layers.roads
              if (!show) return null
              const v = p.village_id ? villageBy.get(p.village_id) : undefined
              const cov = p.village_id ? coverage.get(p.village_id) : undefined
              const demand = cov?.verified_demand_kits ?? v?.verified_kit_demand ?? 0
              const r = p.kind === 'village' ? Math.min(15, 5 + Math.sqrt(demand) * 1.05) : 0
              const contact = v?.contact_status ?? 'unknown'
              const unreachable = (cov && !cov.reachable) || (v && !v.reachable && demand > 0)
              const frac = cov && cov.verified_demand_kits > 0 ? cov.allocated_kits / cov.verified_demand_kits : null
              return (
                <g
                  key={p.id}
                  className={
                    'atlas-node ' +
                    p.kind +
                    ' c-' +
                    contact +
                    (unreachable ? ' cut' : '') +
                    (p.id === active || p.village_id === active || p.warehouse_id === active ? ' on' : '') +
                    (hl.has(p.id) ? ' hl' : '')
                  }
                  transform={`translate(${p.x} ${p.y})`}
                  {...interactive(p.id, p.name + ' · ' + p.kind, () => ({ kind: 'node', id: p.id, node: p }))}
                >
                  <g transform={`scale(${1 / k})`}>
                    <circle r="16" className="hit" />
                    {p.kind === 'warehouse' ? (
                      <>
                        <rect x="-7" y="-7" width="14" height="14" rx="2" transform="rotate(45)" className="mark" />
                      </>
                    ) : p.kind === 'junction' ? (
                      <path d="M-4 0H4M0 -4V4" className="mark" />
                    ) : (
                      <>
                        {contact === 'verification_required' && <circle r={r + 5} className="silent" />}
                        <circle r={r} className="mark" />
                        {frac != null && (
                          <circle
                            r={r + 3}
                            className="cover"
                            pathLength={1}
                            strokeDasharray={`${frac} 1`}
                            transform="rotate(-90)"
                          />
                        )}
                      </>
                    )}
                    {layers.labels && (
                      <text x={p.lx - p.x} y={p.ly - p.y} textAnchor={p.anchor} className={'lbl' + (p.hidden ? ' quiet' : '')}>
                        {p.label}
                      </text>
                    )}
                  </g>
                </g>
              )
            })}
          </g>
          <g className="atlas-frame" aria-hidden>
            {lons.map((v, i) => {
              const x = geo.x(v) * k + view.x
              // Keep labels at least ~64px apart so narrow maps stay legible.
              const gap = lons.length > 1 ? Math.abs(geo.x(lons[1]) - geo.x(lons[0])) * k : 999
              const every = Math.max(1, Math.ceil(64 / gap))
              return i % every === 0 && x > 30 && x < W - 30 ? (
                <text key={v} x={x} y={16} textAnchor="middle">
                  {v.toFixed(2)}°E
                </text>
              ) : null
            })}
            {lats.map((v, i) => {
              const y = geo.y(v) * k + view.y
              const gap = lats.length > 1 ? Math.abs(geo.y(lats[1]) - geo.y(lats[0])) * k : 999
              const every = Math.max(1, Math.ceil(28 / gap))
              return i % every === 0 && y > 30 && y < H - 30 ? (
                <text key={v} x={8} y={y - 4}>
                  {v.toFixed(2)}°N
                </text>
              ) : null
            })}
            <g transform={`translate(${W - 26} ${H - 78})`} className="north">
              <path d="M0 -14L6 6L0 2L-6 6Z" />
              <text y="20" textAnchor="middle">
                N
              </text>
            </g>
            <g transform={`translate(${W - 24 - km * pxPerKm} ${H - 30})`} className="scale">
              <path d={`M0 0V5H${km * pxPerKm}V0`} />
              <text x={(km * pxPerKm) / 2} y="-4" textAnchor="middle">
                {km} km
              </text>
            </g>
          </g>
        </svg>

        {(hovered || hoveredEdge) &&
          (() => {
            const ax = hovered
              ? view.x + hovered.x * k
              : hoveredEdge
                ? view.x + ((at.get(hoveredEdge.from_node_id)?.x ?? 0) + (at.get(hoveredEdge.to_node_id)?.x ?? 0)) * 0.5 * k
                : 0
            const ay = hovered
              ? view.y + hovered.y * k
              : hoveredEdge
                ? view.y + ((at.get(hoveredEdge.from_node_id)?.y ?? 0) + (at.get(hoveredEdge.to_node_id)?.y ?? 0)) * 0.5 * k
                : 0
            const side = ax > W - 280 ? 'side-l' : 'side-r'
            return (
              <div
                className={'map-pop glass-pop ' + side}
                role="dialog"
                aria-label={hovered ? hovered.name : hoveredEdge ? edgeName(hoveredEdge) : 'Map detail'}
                style={{
                  left: side === 'side-r' ? Math.min(ax + 18, W - 268) : Math.max(12, ax - 270),
                  top: Math.max(12, Math.min(ay - 24, H - 148)),
                }}
              >
                <button className="mp-x" aria-label="Close" onClick={() => { setFocus(null); setHover(null) }}>
                  ×
                </button>
                {hovered ? (
                  <>
                    <span className="mp-kind">{hovered.kind}</span>
                    <strong className="mp-title">{hovered.name}</strong>
                    <dl className="mp-dl">
                      {tipVillage && (
                        <>
                          <dt>Verified</dt>
                          <dd>{tipVillage.verified_kit_demand} kits</dd>
                          <dt>Contact</dt>
                          <dd>{tipVillage.contact_status.replaceAll('_', ' ')}</dd>
                        </>
                      )}
                      {tipCover && (
                        <>
                          <dt>Plan</dt>
                          <dd>
                            {tipCover.allocated_kits}/{tipCover.verified_demand_kits} kits
                            {!tipCover.reachable && ' · no open path'}
                          </dd>
                        </>
                      )}
                    </dl>
                  </>
                ) : (
                  hoveredEdge && (
                    <>
                      <span className="mp-kind">{hoveredEdge.status}</span>
                      <strong className="mp-title">{edgeName(hoveredEdge)}</strong>
                      <dl className="mp-dl">
                        <dt>Distance</dt>
                        <dd>{hoveredEdge.distance_km} km</dd>
                        <dt>Travel</dt>
                        <dd>{hoveredEdge.travel_time_min} min</dd>
                      </dl>
                    </>
                  )
                )}
              </div>
            )
          })()}

        <div className="map-dock" ref={layersRef}>
          <div className="atlas-ctl glass-pop" role="toolbar" aria-label="Map view" aria-orientation="vertical">
            <button data-tip="Zoom in" aria-label="Zoom in" disabled={k >= 5} onClick={() => zoom(1.5)}>
              <Plus size={15} />
            </button>
            <button data-tip="Zoom out" aria-label="Zoom out" disabled={k <= 1} onClick={() => zoom(1 / 1.5)}>
              <Minus size={15} />
            </button>
            <i className="dock-sep" aria-hidden />
            <button data-tip="Reset view" aria-label="Reset view" onClick={() => setView({ k: 1, x: 0, y: 0 })}>
              <RotateCcw size={14} />
            </button>
            <i className="dock-sep" aria-hidden />
            <button
              data-tip="Map layers"
              aria-label="Map layers"
              aria-expanded={layersOpen}
              aria-pressed={layersOpen}
              aria-controls="net-layers"
              onClick={() => setLayersOpen(!layersOpen)}
            >
              <Layers size={15} />
            </button>
          </div>
          {layersOpen && (
            <div className="atlas-layers glass-pop" id="net-layers" role="group" aria-labelledby="net-layers-h">
              <div className="ml-h" id="net-layers-h">
                Map layers
              </div>
              {(Object.keys(layerNames) as Layer[])
                .filter((l) => l !== 'routes' || run)
                .map((l) => (
                  <label key={l} className="ml-row">
                    <span>{layerNames[l]}</span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={layers[l]}
                      onChange={(e) => setLayers({ ...layers, [l]: e.target.checked })}
                    />
                  </label>
                ))}
            </div>
          )}
        </div>
        <div className="atlas-legend glass" aria-label="Map legend">
          <span>
            <i className="lg-v" /> Village · size = verified kits
          </span>
          <span>
            <i className="lg-s" /> Contact unverified
          </span>
          <span>
            <i className="lg-w" /> Warehouse
          </span>
          <span>
            <i className="lg-c" /> Closed road
          </span>
          {run && (
            <span>
              <i className="lg-r" /> Planned trip · shortest open path
            </span>
          )}
          {ghost && (
            <span>
              <i className="lg-g" /> Baseline trip
            </span>
          )}
        </div>
        {chrome}
        {hint && <div className="atlas-hint">Hold Ctrl or ⌘ and scroll to zoom</div>}
        {overlay}
      </div>
      {inspector && (
        <div className="atlas-inspect" role="status">
          {focus && at.get(focus) ? (
            <InspectNode p={at.get(focus)!} v={villageBy.get(at.get(focus)!.village_id ?? '')} />
          ) : focus && edges.find((e) => e.id === focus) ? (
            (() => {
              const e = edges.find((x) => x.id === focus)!
              return (
                <>
                  <strong>{edgeName(e)}</strong>
                  <span className="tag ops-status" data-value={e.status}>
                    {e.status}
                  </span>
                  {e.distance_km} km · {e.travel_time_min} min
                </>
              )
            })()
          ) : (
            <>
              Select a place or road to inspect it. Lines are straight segments between recorded coordinates; no
              basemap.
            </>
          )}
        </div>
      )}
      {tables && <AtlasTables nodes={nodes} edges={edges} edgeName={edgeName} pick={pick} />}
      <span className="sr">
        Bounds {la0.toFixed(3)}–{la1.toFixed(3)}°N, {lo0.toFixed(3)}–{lo1.toFixed(3)}°E.
      </span>
    </div>
  )
}

export function InspectNode({ p, v }: { p: NodeRow; v?: Village }) {
  return (
    <>
      {p.village_id ? (
        <a className="ops-link" href={'/villages?id=' + p.village_id}>
          {p.name} ↗
        </a>
      ) : (
        <strong>{p.name}</strong>
      )}
      <span className="tag ops-status" data-value={p.kind}>
        {p.kind}
      </span>
      <span className="mono">
        {p.latitude}°, {p.longitude}°
      </span>
      {v && (
        <>
          <span className="tag ops-status" data-value={v.contact_status}>
            {v.contact_status.replaceAll('_', ' ')}
          </span>
          {v.verified_kit_demand} verified kits · {v.reachable ? 'Reachable' : 'Unreachable'}
        </>
      )}
    </>
  )
}

export function AtlasTables({
  nodes,
  edges,
  edgeName,
  pick,
}: {
  nodes: NodeRow[]
  edges: Edge[]
  edgeName: (e: Edge) => string
  pick: (p: Pick) => void
}) {
  return (
    <details className="atlas-tables">
      <summary>
        Network tables · {nodes.length} nodes / {edges.length} roads
      </summary>
      <div className="ops-table" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">Location</th>
              <th scope="col">Kind</th>
              <th scope="col">Latitude</th>
              <th scope="col">Longitude</th>
            </tr>
          </thead>
          <tbody>
            {nodes.map((n) => (
              <tr key={n.id}>
                <td>
                  {n.village_id ? (
                    <a className="ops-link" href={'/villages?id=' + n.village_id}>
                      {n.name}
                    </a>
                  ) : (
                    <button className="linkish" onClick={() => pick({ kind: 'node', id: n.id, node: n })}>
                      {n.name}
                    </button>
                  )}
                </td>
                <td>{n.kind}</td>
                <td>{n.latitude}</td>
                <td>{n.longitude}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="ops-table" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">Connection</th>
              <th scope="col">Status</th>
              <th scope="col">Km</th>
              <th scope="col">Minutes</th>
            </tr>
          </thead>
          <tbody>
            {edges.map((e) => (
              <tr key={e.id}>
                <td>
                  <button className="linkish" onClick={() => pick({ kind: 'edge', id: e.id, edge: e })}>
                    {edgeName(e)}
                  </button>
                </td>
                <td>
                  <span className="tag ops-status" data-value={e.status}>
                    {e.status}
                  </span>
                </td>
                <td>{e.distance_km}</td>
                <td>{e.travel_time_min}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

const GeoAtlas = lazy(() => import('./GeoAtlas'))
type MapMode = 'terrain' | 'network'
const MODE_KEY = 'tg-map'
function hasWebGL() {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}
const readMode = (): MapMode => (localStorage.getItem(MODE_KEY) === 'network' ? 'network' : 'terrain')

export function MapModeSwitch({ mode, set, note }: { mode: MapMode; set: (m: MapMode) => void; note?: string }) {
  return (
    <div className="map-mode glass" role="group" aria-label="Map view type">
      <button aria-pressed={mode === 'terrain'} onClick={() => set('terrain')} disabled={!!note} title={note}>
        <Mountain size={14} /> Terrain
      </button>
      <button aria-pressed={mode === 'network'} onClick={() => set('network')}>
        <NetworkIcon size={14} /> Network
      </button>
    </div>
  )
}

/**
 * The operational map. Terrain view: MapLibre with bundled real geography and the synthetic network on top.
 * Network view (and the automatic fallback when WebGL is unavailable): the schematic SVG diagram.
 */
export function Atlas(props: AtlasProps) {
  const [mode, setMode] = useState<MapMode>(readMode)
  const [failed, setFailed] = useState(() => !hasWebGL())
  useEffect(() => {
    const f = () => setMode(readMode())
    window.addEventListener('tg-map', f)
    return () => window.removeEventListener('tg-map', f)
  }, [])
  const set = (m: MapMode) => {
    localStorage.setItem(MODE_KEY, m)
    setMode(m)
    window.dispatchEvent(new Event('tg-map'))
  }
  if (mode === 'terrain' && !failed)
    return (
      <Suspense
        fallback={
          <div className={'atlas geo ' + (props.className ?? '')}>
            <div className="atlas-stage geo-stage">
              <div className="geo-loading" />
            </div>
          </div>
        }
      >
        <GeoAtlas {...props} onFail={() => setFailed(true)} onMode={set} />
      </Suspense>
    )
  return (
    <NetworkAtlas
      {...props}
      chrome={
        <MapModeSwitch
          mode="network"
          set={set}
          note={failed ? 'Terrain view needs WebGL, which is unavailable here' : undefined}
        />
      }
    />
  )
}
