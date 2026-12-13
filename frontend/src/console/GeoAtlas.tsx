import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import maplibregl, { type GeoJSONSource, type Map as MLMap, type StyleSpecification } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Box, Layers, Maximize2, Minimize2, Minus, Plus, RotateCcw, Warehouse, X } from 'lucide-react'
import type * as GeoJSON from 'geojson'
import type { S } from '../api'
import { tripPaths } from './paths'
import { AtlasTables, InspectNode, MapModeSwitch, placeLabels, short, type AtlasProps, type Pick } from './Atlas'

type NodeRow = S['RoadNode']
type Edge = S['RoadEdge']
type FC = GeoJSON.FeatureCollection

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/* Geography bundled with the app (no tile service, no key):
   - /geo/odisha.json: Natural Earth 1:10m land, coastline, rivers and populated places, public domain,
     clipped to 84.3–88.1°E, 18.7–21.7°N.
   - /geo/dem/{z}/{x}/{y}.png: Terrarium-encoded elevation (Mapzen Terrain Tiles on AWS Open Data;
     SRTM and GMTED2010 courtesy of USGS, ETOPO1 courtesy of NOAA), zoom 6–9 over the same area. */
const DEM_BOUNDS: [number, number, number, number] = [84.375, 18.979, 87.891, 21.289]
const MAX_BOUNDS: [[number, number], [number, number]] = [
  [84.45, 18.9],
  [87.8, 21.3],
]

const C = {
  ocean: '#081a2b',
  shelf: '#123547',
  land: '#2a4230',
  coast: '#8fa59b',
  river: '#2f5d74',
  road: '#b9a684',
  closed: '#e7796d',
  route: '#65d9c6',
  ghost: '#8db4f5',
}

/* Maps that share a sync key follow each other's camera (before/after comparison). */
const groups = new Map<string, Set<MLMap>>()

function pointInRing(x: number, y: number, ring: number[][]) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i],
      [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
function onLand(land: GeoJSON.Geometry | null, lon: number, lat: number) {
  if (!land) return null
  const polys = land.type === 'Polygon' ? [land.coordinates] : land.type === 'MultiPolygon' ? land.coordinates : []
  return polys.some(
    (p) => pointInRing(lon, lat, p[0] as number[][]) && !p.slice(1).some((h) => pointInRing(lon, lat, h as number[][])),
  )
}

/* Illustrative display position. A few synthetic coordinates fall just offshore of the real Natural Earth
   coastline. For legibility the map draws such a node at the nearest point that is safely on land (searching
   outwards in rings, deterministic). Only the drawing moves: the recorded coordinates, the topology, every
   distance and every solver input stay exactly as the API returns them, and the popup shows the recorded values. */
function inland(
  land: GeoJSON.Geometry | null,
  lon: number,
  lat: number,
  others: [number, number][] = [],
): [number, number] | null {
  if (!land || onLand(land, lon, lat) !== false) return null
  const k = Math.cos((lat * Math.PI) / 180)
  const cands: [number, number, number][] = []
  let first = 0
  for (let r = 0.02; r <= 0.6; r += 0.02) {
    if (first && r > first + 0.12) break
    for (let i = 0; i < 32; i++) {
      const a = (i / 32) * Math.PI * 2
      const dx = Math.cos(a) / k,
        dy = Math.sin(a)
      if (!onLand(land, lon + dx * r, lat + dy * r) || !onLand(land, lon + dx * (r + 0.05), lat + dy * (r + 0.05)))
        continue
      first ||= r
      const x = lon + dx * (r + 0.03),
        y = lat + dy * (r + 0.03)
      // keep clear of neighbouring nodes so the moved marker does not sit on top of another one
      const clear = Math.min(1, ...others.map(([ox, oy]) => Math.hypot((ox - x) * k, oy - y)))
      cands.push([x, y, Math.min(clear, 0.09) * 10 - (r - first)])
    }
  }
  if (!cands.length) return null
  const [x, y] = cands.reduce((m, c) => (c[2] > m[2] ? c : m))
  return [+x.toFixed(4), +y.toFixed(4)]
}

/* Drawn geometry of one synthetic link: a straight segment, or, when that segment would cross open sea, a gentle
   inland bow. The link is still a synthetic connection between two recorded nodes, not a real road alignment. */
function linkLine(land: GeoJSON.Geometry | null, a: [number, number], b: [number, number]): number[][] {
  const straight = [a, b]
  if (!land) return straight
  const dry = (pts: number[][]) => pts.every(([x, y]) => onLand(land, x, y) !== false)
  const lerp = (t: number) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
  if (dry(Array.from({ length: 13 }, (_, i) => lerp((i + 1) / 14)))) return straight
  const mx = (a[0] + b[0]) / 2,
    my = (a[1] + b[1]) / 2,
    px = -(b[1] - a[1]),
    py = b[0] - a[0]
  for (const off of [0.18, -0.18, 0.32, -0.32, 0.48, -0.48]) {
    const cx = mx + px * off,
      cy = my + py * off
    const pts = Array.from({ length: 25 }, (_, i) => {
      const t = i / 24,
        u = 1 - t
      return [u * u * a[0] + 2 * u * t * cx + t * t * b[0], u * u * a[1] + 2 * u * t * cy + t * t * b[1]]
    })
    if (dry(pts.slice(1, -1))) return pts
  }
  return straight
}

function circle(lon: number, lat: number, km: number, n = 28) {
  const ring: [number, number][] = []
  const dLat = km / 111.32,
    dLon = km / (111.32 * Math.cos((lat * Math.PI) / 180))
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * Math.PI * 2
    ring.push([lon + Math.cos(a) * dLon, lat + Math.sin(a) * dLat])
  }
  return ring
}

const PAD = { top: 64, right: 96, bottom: 96, left: 48 }
const PAD_FILL = { top: 96, right: 84, bottom: 64, left: 64 }
const empty: FC = { type: 'FeatureCollection', features: [] }

function style(origin: string): StyleSpecification {
  const dem = {
    type: 'raster-dem' as const,
    tiles: [origin + '/geo/dem/{z}/{x}/{y}.png'],
    tileSize: 256,
    encoding: 'terrarium' as const,
    minzoom: 6,
    maxzoom: 9,
    bounds: DEM_BOUNDS,
  }
  return {
    version: 8,
    sources: {
      geo: { type: 'geojson', data: origin + '/geo/odisha.json' },
      shade: dem,
      dem,
      // Coarser tiles (zoom 5–7) over a wider area, so wide or pitched views never show a hard terrain edge.
      demw: {
        ...dem,
        tiles: [origin + '/geo/dem-wide/{z}/{x}/{y}.png'],
        minzoom: 5,
        maxzoom: 7,
        bounds: [81.5, 16.5, 90.5, 24],
      },
      roads: { type: 'geojson', data: empty },
      ghost: { type: 'geojson', data: empty },
      routes: { type: 'geojson', data: empty, lineMetrics: true },
      closures: { type: 'geojson', data: empty },
      columns: { type: 'geojson', data: empty },
    },
    layers: [
      {
        id: 'ocean',
        type: 'background',
        paint: { 'background-color': C.ocean },
      },
      // shallow-water shelf: a wide soft band along the real coastline
      {
        id: 'shelf',
        type: 'line',
        source: 'geo',
        filter: ['==', ['get', 'k'], 'coast'],
        paint: {
          'line-color': C.shelf,
          'line-width': ['interpolate', ['exponential', 1.6], ['zoom'], 7, 10, 10, 60],
          'line-blur': ['interpolate', ['exponential', 1.6], ['zoom'], 7, 8, 10, 50],
          'line-opacity': 0.85,
        },
      },
      {
        id: 'land',
        type: 'fill',
        source: 'geo',
        filter: ['==', ['get', 'k'], 'land'],
        paint: { 'fill-color': C.land },
      },
      // Hypsometric and bathymetric tint from the bundled elevation tiles (real data: SRTM/GMTED land, ETOPO1 sea floor).
      {
        id: 'relief-wide',
        type: 'color-relief',
        source: 'demw',
        paint: {
          'color-relief-opacity': 1,
          'color-relief-color': [
            'interpolate',
            ['linear'],
            ['elevation'],
            -3000,
            '#050f1c',
            -2000,
            '#071a2b',
            -1000,
            '#0a2438',
            -200,
            '#0e3247',
            -60,
            '#134257',
            -15,
            '#1b5466',
            -1,
            '#235f6c',
            0,
            '#26392c',
            8,
            '#2c4431',
            25,
            '#344e36',
            60,
            '#405839',
            120,
            '#52603d',
            250,
            '#676643',
            450,
            '#77694c',
            700,
            '#85765d',
            1100,
            '#9a8f7c',
          ],
        },
      },
      {
        id: 'hillshade-wide',
        type: 'hillshade',
        source: 'demw',
        paint: {
          'hillshade-exaggeration': 0.6,
          'hillshade-shadow-color': 'rgba(0, 5, 9, 0.62)',
          'hillshade-highlight-color': 'rgba(255, 238, 205, 0.22)',
          'hillshade-accent-color': 'rgba(0, 0, 0, 0.18)',
          'hillshade-illumination-direction': 315,
        },
      },
      // Hypsometric and bathymetric tint from the bundled elevation tiles (real data: SRTM/GMTED land, ETOPO1 sea floor).
      {
        id: 'relief',
        type: 'color-relief',
        source: 'dem',
        paint: {
          'color-relief-opacity': 1,
          'color-relief-color': [
            'interpolate',
            ['linear'],
            ['elevation'],
            -3000,
            '#050f1c',
            -2000,
            '#071a2b',
            -1000,
            '#0a2438',
            -200,
            '#0e3247',
            -60,
            '#134257',
            -15,
            '#1b5466',
            -1,
            '#235f6c',
            0,
            '#26392c',
            8,
            '#2c4431',
            25,
            '#344e36',
            60,
            '#405839',
            120,
            '#52603d',
            250,
            '#676643',
            450,
            '#77694c',
            700,
            '#85765d',
            1100,
            '#9a8f7c',
          ],
        },
      },
      {
        id: 'hillshade',
        type: 'hillshade',
        source: 'shade',
        paint: {
          'hillshade-exaggeration': 0.6,
          'hillshade-shadow-color': 'rgba(0, 5, 9, 0.62)',
          'hillshade-highlight-color': 'rgba(255, 238, 205, 0.22)',
          'hillshade-accent-color': 'rgba(0, 0, 0, 0.18)',
          'hillshade-illumination-direction': 315,
        },
      },
      {
        id: 'lakes',
        type: 'fill',
        source: 'geo',
        filter: ['==', ['get', 'k'], 'lake'],
        paint: { 'fill-color': '#0b2333' },
      },
      {
        id: 'rivers',
        type: 'line',
        source: 'geo',
        filter: ['==', ['get', 'k'], 'river'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': C.river,
          'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.8, 11, 2.6],
          'line-opacity': 0.9,
        },
      },
      {
        id: 'coast',
        type: 'line',
        source: 'geo',
        filter: ['==', ['get', 'k'], 'coast'],
        paint: {
          'line-color': C.coast,
          'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.6, 11, 1.4],
          'line-opacity': 0.55,
        },
      },
      // ——— synthetic operational overlay ———
      {
        id: 'roads-case',
        type: 'line',
        source: 'roads',
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': '#04090d',
          'line-width': ['case', ['get', 'hl'], 7, 4.5],
          'line-opacity': 0.6,
        },
      },
      {
        id: 'roads',
        type: 'line',
        source: 'roads',
        filter: ['==', ['get', 'status'], 'open'],
        layout: { 'line-cap': 'round' },
        paint: {
          'line-color': ['case', ['get', 'on'], '#f4ead6', ['get', 'hl'], '#f4ead6', C.road],
          'line-width': ['case', ['any', ['get', 'on'], ['get', 'hl']], 2.6, 1.4],
          'line-opacity': ['case', ['get', 'used'], 0.4, 0.75],
        },
      },
      {
        id: 'roads-closed',
        type: 'line',
        source: 'roads',
        filter: ['==', ['get', 'status'], 'closed'],
        paint: {
          'line-color': C.closed,
          'line-width': ['case', ['any', ['get', 'on'], ['get', 'hl']], 3, 2],
          'line-dasharray': [2, 1.6],
        },
      },
      {
        id: 'ghost',
        type: 'line',
        source: 'ghost',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': C.ghost,
          'line-width': 2,
          'line-dasharray': [0.6, 1.8],
          'line-opacity': 0.85,
        },
      },
      {
        id: 'routes-under',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#03100f',
          'line-width': ['+', ['get', 'w'], 3],
          'line-opacity': 0.55,
        },
      },
      {
        id: 'routes',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-width': ['get', 'w'],
          'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, C.route, 1, C.route],
        },
      },
      {
        id: 'routes-flow',
        type: 'line',
        source: 'routes',
        layout: { 'line-cap': 'butt', 'line-join': 'round' },
        paint: {
          'line-color': '#eafffb',
          'line-width': 1.3,
          'line-opacity': 0.75,
          'line-dasharray': [0, 4, 3],
        },
      },
      {
        id: 'roads-hit',
        type: 'line',
        source: 'roads',
        paint: {
          'line-color': '#000',
          'line-width': 16,
          'line-opacity': 0.001,
        },
      },
      {
        id: 'columns',
        type: 'fill-extrusion',
        source: 'columns',
        paint: {
          'fill-extrusion-color': ['get', 'color'],
          'fill-extrusion-height': ['get', 'h'],
          'fill-extrusion-opacity': 0,
          'fill-extrusion-vertical-gradient': true,
        },
      },
    ],
  }
}

// MapLibre's "animated line" technique: step a dash pattern so the gap travels along the line.
const DASHES = [
  [0, 4, 3],
  [0.5, 4, 2.5],
  [1, 4, 2],
  [1.5, 4, 1.5],
  [2, 4, 1],
  [2.5, 4, 0.5],
  [3, 4, 0],
  [0, 0.5, 3, 3.5],
  [0, 1, 3, 3],
  [0, 1.5, 3, 2.5],
  [0, 2, 3, 2],
  [0, 2.5, 3, 1.5],
  [0, 3, 3, 1],
  [0, 3.5, 3, 0.5],
]

type Props = AtlasProps & {
  onFail: () => void
  onMode: (m: 'terrain' | 'network') => void
  sync?: string
}

export default function GeoAtlas({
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
  label = 'Terrain map with the synthetic road network drawn at its recorded coordinates',
  onFail,
  onMode,
  sync,
  popup,
  onClear,
}: Props) {
  const pad = className.includes('fill') ? PAD_FILL : PAD
  // The command-centre map rests at a gentle perspective; workspace maps rest flat.
  const lean = className.includes('fill') ? { pitch: 32, bearing: -6 } : { pitch: 0, bearing: 0 }
  const edges = useMemo(() => {
    if (!snapshotRoads || !run) return network.edges
    const snap = new Map(run.input_snapshot.edges.map((e) => [e.edge_id, e.status]))
    return network.edges.map((e) => (snap.has(e.id) ? { ...e, status: snap.get(e.id)! } : e))
  }, [network.edges, run, snapshotRoads])
  const wrap = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MLMap | null>(null)
  const [ready, setReady] = useState(false)
  const [hover, setHover] = useState<string | null>(null)
  const [focus, setFocus] = useState<string | null>(null)
  const [tilt, setTilt] = useState(false)
  const [full, setFull] = useState(false)
  const [layersOpen, setLayersOpen] = useState(false)
  const [layers, setLayers] = useState({
    terrain: true,
    roads: true,
    routes: true,
    places: true,
    labels: true,
  })
  const [land, setLand] = useState<GeoJSON.Geometry | null>(null)
  const nodes = useMemo<(NodeRow & { rec?: [number, number] })[]>(
    () =>
      network.nodes.map((n) => {
        const p = inland(
          land,
          n.longitude,
          n.latitude,
          network.nodes.filter((o) => o.id !== n.id).map((o) => [o.longitude, o.latitude]),
        )
        return p ? { ...n, longitude: p[0], latitude: p[1], rec: [n.longitude, n.latitude] } : n
      }),
    [network.nodes, land],
  )
  const tipRef = useRef<HTMLDivElement>(null)
  const layersRef = useRef<HTMLDivElement>(null)
  const [places, setPlaces] = useState<{ name: string; lon: number; lat: number }[]>([])
  const [els, setEls] = useState<Map<string, HTMLDivElement>>(new Map())
  const [labelPos, setLabelPos] = useState<Map<string, { dx: number; dy: number; anchor: 'start' | 'end' }>>(new Map())
  const [labelZoom, setLabelZoom] = useState(true)
  const [hiddenPlaces, setHiddenPlaces] = useState<Set<string>>(new Set())
  const [hiddenLabels, setHiddenLabels] = useState<Set<string>>(new Set())

  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])
  const paths = useMemo(() => (run ? tripPaths(run) : []), [run])
  const ghostPaths = useMemo(() => (ghost ? tripPaths(ghost) : []), [ghost])
  const villageBy = useMemo(() => new Map((villages ?? []).map((v) => [v.id, v])), [villages])
  const coverage = useMemo(() => new Map((run?.village_coverage ?? []).map((v) => [v.village_id, v])), [run])
  const urgency = useMemo(
    () => new Map((run?.input_snapshot.villages ?? []).map((v) => [v.village_id, v.urgency])),
    [run],
  )
  const stock = useMemo(() => new Map((run?.input_snapshot.warehouses ?? []).map((w) => [w.warehouse_id, w])), [run])
  const routeEdges = useMemo(() => new Set(paths.flatMap((p) => p.edges)), [paths])
  const hl = useMemo(() => new Set(highlight ?? []), [highlight])
  const active = hover ?? focus ?? selected ?? null
  const edgeName = (e: Edge) =>
    short(byId.get(e.from_node_id)?.name ?? '?') +
    (e.bidirectional ? ' ↔ ' : ' → ') +
    short(byId.get(e.to_node_id)?.name ?? '?')
  const offshore = useMemo(() => new Set(nodes.filter((n) => n.rec).map((n) => n.id)), [nodes])
  const geomOf = useMemo(() => {
    const cache = new Map<string, number[][]>()
    return (fromId: string, toId: string) => {
      const a = byId.get(fromId),
        b = byId.get(toId)
      if (!a || !b) return null
      const flip = fromId > toId
      const key = flip ? toId + '|' + fromId : fromId + '|' + toId
      if (!cache.has(key)) {
        const [p, q] = flip ? [b, a] : [a, b]
        cache.set(key, linkLine(land, [p.longitude, p.latitude], [q.longitude, q.latitude]))
      }
      const g = cache.get(key)!
      return flip ? g.slice().reverse() : g
    }
  }, [byId, land])
  const demandOf = (n: NodeRow) => {
    const v = n.village_id ? villageBy.get(n.village_id) : undefined
    const cov = n.village_id ? coverage.get(n.village_id) : undefined
    return cov?.verified_demand_kits ?? v?.verified_kit_demand ?? 0
  }

  // ——— create the map once ———
  useEffect(() => {
    if (!box.current) return
    let map: MLMap
    try {
      map = new maplibregl.Map({
        container: box.current,
        style: style(location.origin),
        bounds: bboxOf(nodes),
        fitBoundsOptions: { padding: 40 },
        maxBounds: MAX_BOUNDS,
        minZoom: 7,
        maxZoom: 13,
        attributionControl: false,
        cooperativeGestures: true,
        dragRotate: true,
        pitchWithRotate: true,
        fadeDuration: 0,
        canvasContextAttributes: { antialias: true },
      })
    } catch {
      onFail()
      return
    }
    mapRef.current = map
    map.on('load', () => {
      map.resize()
      map.fitBounds(bboxOf(nodes), { padding: pad, duration: 0, ...lean })
      map.setSky({
        'sky-color': '#0a1824',
        'horizon-color': '#173247',
        'fog-color': '#071521',
        'sky-horizon-blend': 0.6,
        'horizon-fog-blend': 0.7,
        'fog-ground-blend': 0.5,
      })
      setReady(true)
    })
    map.on('webglcontextlost', () => onFail())
    map.on('error', (e) => {
      // A missing geography file degrades to ocean + network; it never blocks the map.
      if (String(e.error?.message ?? '').includes('WebGL')) onFail()
    })
    map.on('zoomend', () => setLabelZoom(map.getZoom() > 7.4))
    fetch('/geo/odisha.json')
      .then((r) => r.json())
      .then((g: FC) => {
        setLand(g.features.find((f) => f.properties?.k === 'land')?.geometry ?? null)
        setPlaces(
          g.features
            .filter((f) => f.properties?.k === 'place' && f.geometry.type === 'Point')
            .map((f) => {
              const [lon, lat] = (f.geometry as GeoJSON.Point).coordinates
              return { name: f.properties!.name as string, lon, lat }
            }),
        )
      })
      .catch(() => {})
    // camera sync
    let group: Set<MLMap> | undefined
    let syncing = false
    if (sync) {
      group = groups.get(sync) ?? new Set()
      groups.set(sync, group)
      group.add(map)
      map.on('move', (e) => {
        if (syncing || !(e as { originalEvent?: Event }).originalEvent) return
        group!.forEach((m) => {
          if (m === map) return
          ;(m as MLMap & { _tgSync?: boolean })._tgSync = true
          m.jumpTo({
            center: map.getCenter(),
            zoom: map.getZoom(),
            bearing: map.getBearing(),
            pitch: map.getPitch(),
          })
          ;(m as MLMap & { _tgSync?: boolean })._tgSync = false
        })
      })
      map.on('movestart', () => {
        syncing = !!(map as MLMap & { _tgSync?: boolean })._tgSync
      })
      map.on('moveend', () => (syncing = false))
    }
    // Keep the whole network in view while the box settles into its final size,
    // until the operator pans or zooms. Polling never triggers this.
    let touched = false
    const mark = (e: { originalEvent?: unknown }) => {
      if (e.originalEvent) touched = true
    }
    map.on('dragstart', mark)
    map.on('zoomstart', mark)
    map.on('rotatestart', mark)
    const ro = new ResizeObserver(() => {
      map.resize()
      if (!touched && map.loaded()) map.fitBounds(bboxOf(nodes), { padding: pad, duration: 0, ...lean })
    })
    ro.observe(box.current)
    return () => {
      ro.disconnect()
      group?.delete(map)
      map.remove()
      mapRef.current = null
      setReady(false)
    }
    // the map is created once per mount; data flows in through the effects below
  }, [])

  // ——— DOM markers (rendered with React portals) ———
  // Markers are created once per node and only moved afterwards, so 5 s polling and hover re-renders never
  // replace the element under the pointer (a replaced element would swallow the click).
  const markerRef = useRef(new Map<string, { m: maplibregl.Marker; el: HTMLDivElement }>())
  const press = useRef<{ id: string; x: number; y: number; t: number } | null>(null)
  const pressedAt = useRef(0)
  useEffect(() => {
    const up = (e: PointerEvent) => {
      const p = press.current
      press.current = null
      if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6 || performance.now() - p.t > 800) return
      const n = byIdRef.current.get(p.id)
      if (!n) return
      pressedAt.current = performance.now()
      pickRef.current({ kind: 'node', id: n.id, node: n })
    }
    addEventListener('pointerup', up, true)
    return () => removeEventListener('pointerup', up, true)
  }, [])
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const have = markerRef.current
    const want = new Map<string, [number, number, string]>()
    for (const n of nodes) want.set(n.id, [n.longitude, n.latitude, 'gm-anchor'])
    for (const p of places) want.set('place:' + p.name, [p.lon, p.lat, 'gm-anchor gm-place-anchor'])
    let changed = false
    for (const [id, [lon, lat, cls]] of want) {
      const cur = have.get(id)
      if (cur) cur.m.setLngLat([lon, lat])
      else {
        const el = document.createElement('div')
        el.className = cls
        // MapLibre captures the pointer on press, so the release and click are retargeted to the canvas.
        // A press that starts on a marker is remembered and resolved on release (see the pointerup effect).
        if (!id.startsWith('place:'))
          el.addEventListener('pointerdown', (e) => {
            press.current = { id, x: e.clientX, y: e.clientY, t: performance.now() }
          })
        have.set(id, {
          el,
          m: new maplibregl.Marker({ element: el, anchor: 'center', subpixelPositioning: true }).setLngLat([lon, lat]).addTo(map),
        })
        changed = true
      }
    }
    for (const [id, cur] of have)
      if (!want.has(id)) {
        cur.m.remove()
        have.delete(id)
        changed = true
      }
    if (changed) setEls(new Map([...have].map(([id, v]) => [id, v.el])))
  }, [nodes, places])
  useEffect(() => {
    const have = markerRef.current
    return () => {
      have.forEach((v) => v.m.remove())
      have.clear()
    }
  }, [])

  // ——— label placement in screen space, recomputed as the camera moves ———
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    let raf = 0
    const place = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const { width: W, height: H } = map.getContainer().getBoundingClientRect()
        const pts = nodes.map((n) => {
          const p = map.project([n.longitude, n.latitude])
          const d = n.kind === 'village' ? demandOf(n) : 0
          return { ...n, x: p.x, y: p.y, label: short(n.name) + (d ? ' ' + d : '') }
        })
        const at = new Map(pts.map((p) => [p.id, p]))
        const segs = edges.flatMap((e) => {
          const a = at.get(e.from_node_id),
            b = at.get(e.to_node_id)
          return a && b ? [[a.x, a.y, b.x, b.y] as [number, number, number, number]] : []
        })
        const placed = placeLabels(pts, segs, W, H)
        setHiddenPlaces(
          new Set(
            places
              .filter((pl) => {
                const q = map.project([pl.lon, pl.lat])
                return (
                  pts.some((n) => Math.abs(n.x - q.x) < 70 && Math.abs(n.y - q.y) < 22) ||
                  placed.some((n) => Math.abs(n.lx - q.x) < 60 && Math.abs(n.ly - q.y) < 16)
                )
              })
              .map((pl) => pl.name),
          ),
        )
        // Collision pass: keep warehouses, then villages by verified demand; drop labels that would still overlap.
        const rank = (p: (typeof placed)[number]) =>
          p.kind === 'warehouse' ? 1e6 : p.kind === 'village' ? demandOf(p as NodeRow) + 1 : -1
        const kept: { x0: number; y0: number; x1: number; y1: number }[] = []
        const dots = placed.map((p) => ({ x0: p.x - 7, y0: p.y - 7, x1: p.x + 7, y1: p.y + 7, id: p.id }))
        const hidden = new Set<string>()
        for (const p of placed.slice().sort((a, b) => rank(b) - rank(a))) {
          if (p.kind === 'junction') continue
          const w = p.label.length * 6.4 + 8
          const x0 = p.anchor === 'start' ? p.lx : p.lx - w
          const b = { x0, y0: p.ly - 11, x1: x0 + w, y1: p.ly + 4 }
          const clash = (o: typeof b) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0
          if (kept.some(clash) || dots.some((o) => o.id !== p.id && clash(o))) hidden.add(p.id)
          else kept.push(b)
        }
        setHiddenLabels(hidden)
        setLabelPos(new Map(placed.map((p) => [p.id, { dx: p.lx - p.x, dy: p.ly - p.y, anchor: p.anchor }])))
      })
    }
    place()
    map.on('moveend', place)
    map.on('resize', place)
    return () => {
      cancelAnimationFrame(raf)
      map.off('moveend', place)
      map.off('resize', place)
    }
  }, [ready, nodes, edges, places, villageBy, coverage])

  // ——— overlay data; setData only when the content actually changes, so 5 s polling restarts nothing ———
  const roadsFC = useMemo<FC>(
    () => ({
      type: 'FeatureCollection',
      features: edges.flatMap((e) => {
        const a = byId.get(e.from_node_id),
          b = byId.get(e.to_node_id)
        if (!a || !b) return []
        return [
          {
            type: 'Feature',
            id: e.id,
            properties: {
              id: e.id,
              status: e.status,
              used: routeEdges.has(e.id) && layers.routes,
              hl: hl.has(e.id),
              on: e.id === active,
            },
            geometry: {
              type: 'LineString',
              coordinates: geomOf(e.from_node_id, e.to_node_id)!,
            },
          },
        ]
      }),
    }),
    [edges, byId, geomOf, routeEdges, hl, active, layers.routes],
  )
  const maxKits = Math.max(1, ...paths.map((p) => p.kits))
  const line = (ids: string[]) =>
    ids.slice(1).flatMap((id, i) => {
      const g = geomOf(ids[i], id)
      return g ? (i ? g.slice(1) : g) : []
    })
  const routesFC = useMemo<FC>(
    () => ({
      type: 'FeatureCollection',
      features: paths.map((p) => ({
        type: 'Feature',
        properties: { key: p.key, w: 1.6 + (p.kits / maxKits) * 2.6 },
        geometry: { type: 'LineString', coordinates: line(p.nodes) },
      })),
    }),
    [paths, geomOf, maxKits],
  )
  const ghostFC = useMemo<FC>(
    () => ({
      type: 'FeatureCollection',
      features: ghostPaths.map((p) => ({
        type: 'Feature',
        properties: {},
        geometry: { type: 'LineString', coordinates: line(p.nodes) },
      })),
    }),
    [ghostPaths, geomOf],
  )
  const columnsFC = useMemo<FC>(() => {
    const maxD = Math.max(1, ...nodes.map(demandOf))
    return {
      type: 'FeatureCollection',
      features: nodes.flatMap((n) => {
        if (n.kind === 'village') {
          const d = demandOf(n)
          if (!d) return []
          const cov = n.village_id ? coverage.get(n.village_id) : undefined
          const color = !cov
            ? '#c9d6de'
            : !cov.reachable || cov.allocated_kits === 0
              ? '#e7796d'
              : cov.unmet_kits > 0
                ? '#f0a35b'
                : '#65d9c6'
          return [
            {
              type: 'Feature',
              properties: { h: 800 + (d / maxD) * 14000, color },
              geometry: {
                type: 'Polygon',
                coordinates: [circle(n.longitude, n.latitude, 1.5)],
              },
            },
          ]
        }
        if (n.kind === 'warehouse' && n.warehouse_id && stock.get(n.warehouse_id)) {
          const w = stock.get(n.warehouse_id)!
          return [
            {
              type: 'Feature',
              properties: { h: 800 + w.inventory_kits * 90, color: '#e9dcc3' },
              geometry: {
                type: 'Polygon',
                coordinates: [circle(n.longitude, n.latitude, 2, 4)],
              },
            },
          ]
        }
        return []
      }),
    }
  }, [nodes, villageBy, coverage, stock])

  function put(id: string, data: FC) {
    const map = mapRef.current
    const src = map?.getSource(id) as GeoJSONSource | undefined
    if (!src) return false
    const key = JSON.stringify(data)
    const m = map as MLMap & { _tgKeys?: Record<string, string> }
    m._tgKeys ??= {}
    if (m._tgKeys[id] === key) return false
    m._tgKeys[id] = key
    src.setData(data)
    return true
  }
  useEffect(() => {
    if (ready) put('roads', roadsFC)
  }, [ready, roadsFC])
  useEffect(() => {
    if (ready) put('ghost', ghostFC)
  }, [ready, ghostFC])
  useEffect(() => {
    if (ready) put('columns', columnsFC)
  }, [ready, columnsFC])

  // Routes draw in along their path when a different plan arrives (not on polling refreshes).
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    if (!put('routes', routesFC)) return
    const grad = (t: number) =>
      t >= 1
        ? ['interpolate', ['linear'], ['line-progress'], 0, C.route, 1, C.route]
        : [
            'interpolate',
            ['linear'],
            ['line-progress'],
            0,
            C.route,
            Math.max(0.001, t),
            C.route,
            Math.min(1, t + 0.002),
            'rgba(101,217,198,0)',
          ]
    if (reduced() || !routesFC.features.length) return void map.setPaintProperty('routes', 'line-gradient', grad(1))
    let raf = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / 1400)
      const e = 1 - Math.pow(1 - t, 3)
      map.setPaintProperty('routes', 'line-gradient', grad(e))
      if (t < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [ready, routesFC])

  // Flow along planned routes: shows direction warehouse → village. A plan, not vehicle tracking.
  useEffect(() => {
    const map = mapRef.current
    const container = box.current
    if (!ready || !map || !container || !layers.routes || !paths.length) return
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    let visible = false
    let timer: number | undefined
    let step = 0
    const sync = () => {
      clearInterval(timer)
      if (motion.matches || !visible || document.hidden || map.isMoving()) return
      timer = window.setInterval(() => {
        step = (step + 1) % DASHES.length
        map.setPaintProperty('routes-flow', 'line-dasharray', DASHES[step])
      }, 80)
    }
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      sync()
    })
    observer.observe(container)
    motion.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    map.on('movestart', sync)
    map.on('moveend', sync)
    return () => {
      clearInterval(timer)
      observer.disconnect()
      motion.removeEventListener('change', sync)
      document.removeEventListener('visibilitychange', sync)
      map.off('movestart', sync)
      map.off('moveend', sync)
    }
  }, [ready, paths.length, layers.routes])

  // ——— layer visibility ———
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const vis = (id: string, on: boolean) =>
      map.getLayer(id) && map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none')
    vis('hillshade', layers.terrain)
    vis('hillshade-wide', layers.terrain)
    ;['roads', 'roads-case', 'roads-closed', 'roads-hit'].forEach((l) => vis(l, layers.roads))
    ;['routes', 'routes-under', 'routes-flow', 'ghost'].forEach((l) => vis(l, layers.routes))
  }, [ready, layers])

  // The load handler already frames the network. Only reframe for an explicit tilt change.
  const appliedTilt = useRef(false)
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    if (appliedTilt.current === tilt) return
    appliedTilt.current = tilt
    const d = reduced() ? 0 : 560
    if (tilt) {
      map.setTerrain({ source: 'dem', exaggeration: 6 })
      map.fitBounds(bboxOf(nodes), {
        padding: pad,
        pitch: 56,
        bearing: -18,
        duration: d,
      })
      map.setPaintProperty('columns', 'fill-extrusion-opacity', 0.82)
    } else {
      map.setTerrain(null)
      map.fitBounds(bboxOf(nodes), {
        padding: pad,
        ...lean,
        duration: d,
      })
      map.setPaintProperty('columns', 'fill-extrusion-opacity', 0)
    }
  }, [ready, tilt, nodes])

  // ——— road interaction ———
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const onMarker = (e: maplibregl.MapMouseEvent) =>
      performance.now() - pressedAt.current < 500 ||
      !!(e.originalEvent?.target as Element | null)?.closest?.('.gm, .map-pop, .map-dock')
    const enter = (e: maplibregl.MapLayerMouseEvent) => {
      if (onMarker(e)) return
      map.getCanvas().style.cursor = 'pointer'
      setHover((e.features?.[0]?.properties?.id as string) ?? null)
    }
    const leave = () => {
      map.getCanvas().style.cursor = ''
      setHover(null)
    }
    const click = (e: maplibregl.MapLayerMouseEvent) => {
      if (onMarker(e)) return
      const id = e.features?.[0]?.properties?.id as string | undefined
      const edge = edges.find((x) => x.id === id)
      if (edge) pick({ kind: 'edge', id: edge.id, edge })
    }
    const empty = (e: maplibregl.MapMouseEvent) => {
      if (onMarker(e)) return
      if (map.getLayer('roads-hit') && map.queryRenderedFeatures(e.point, { layers: ['roads-hit'] }).length) return
      clear()
    }
    map.on('click', empty)
    map.on('mouseout', leave)
    map.on('mousemove', 'roads-hit', enter)
    map.on('mouseleave', 'roads-hit', leave)
    map.on('click', 'roads-hit', click)
    return () => {
      map.off('mousemove', 'roads-hit', enter)
      map.off('mouseleave', 'roads-hit', leave)
      map.off('click', 'roads-hit', click)
      map.off('click', empty)
      map.off('mouseout', leave)
    }
  }, [ready, edges])

  // ——— camera follows an external selection ———
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map || !selected) return
    const n = nodes.find((x) => x.id === selected || x.village_id === selected || x.warehouse_id === selected)
    if (!n) return
    map.easeTo({
      center: [n.longitude, n.latitude],
      zoom: Math.max(map.getZoom(), 9.6),
      duration: reduced() ? 0 : 480,
    })
  }, [ready, selected, nodes])

  // fullscreen
  useEffect(() => {
    const f = () => {
      setFull(document.fullscreenElement === wrap.current)
      setTimeout(() => mapRef.current?.resize(), 60)
    }
    document.addEventListener('fullscreenchange', f)
    return () => document.removeEventListener('fullscreenchange', f)
  }, [])

  function pick(p: Pick) {
    setFocus(p.id)
    onPick?.(p)
  }
  const pickRef = useRef(pick)
  pickRef.current = pick
  const byIdRef = useRef(byId)
  byIdRef.current = byId
  function clear() {
    setFocus(null)
    onClearRef.current?.()
  }
  const onClearRef = useRef(onClear)
  onClearRef.current = onClear

  // ——— popup anchored to the selected (or hovered) marker, kept in place while the camera moves ———
  const target = hover ?? focus
  const anchorOf = (id: string | null) => {
    const map = mapRef.current
    if (!map || !id) return null
    const n = byId.get(id)
    if (n) return map.project([n.longitude, n.latitude])
    const e = edges.find((x) => x.id === id)
    const g = e && geomOf(e.from_node_id, e.to_node_id)
    if (!g) return null
    const m = g.length > 2 ? g[Math.floor(g.length / 2)] : [(g[0][0] + g[1][0]) / 2, (g[0][1] + g[1][1]) / 2]
    return map.project(m as [number, number])
  }
  const placeTip = () => {
    const map = mapRef.current
    const tip = tipRef.current
    if (!map || !tip) return
    const p = anchorOf(target)
    tip.hidden = !p
    if (!p) return
    const { width: W, height: H } = map.getContainer().getBoundingClientRect()
    const w = tip.offsetWidth,
      h = tip.offsetHeight
    const gap = 16,
      railR = 64
    const side: 'r' | 'l' = p.x + gap + w <= W - railR || p.x - gap - w < 12 ? 'r' : 'l'
    const x = Math.max(12, Math.min(W - railR - w, side === 'r' ? p.x + gap : p.x - gap - w))
    const y = Math.max(64, Math.min(H - h - 44, p.y - h / 2))
    // Track the marker in the same map frame, independently of the entrance animation.
    tip.style.translate = x + 'px ' + y + 'px'
    tip.style.setProperty('--ay', Math.max(14, Math.min(h - 14, p.y - y)) + 'px')
    tip.classList.toggle('side-r', side === 'r')
    tip.classList.toggle('side-l', side === 'l')
  }
  const placeRef = useRef(placeTip)
  placeRef.current = placeTip
  useLayoutEffect(() => {
    if (ready) placeRef.current()
  }, [ready, target, focus, nodes, popup])
  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    const f = () => placeRef.current()
    map.on('move', f)
    map.on('resize', f)
    return () => {
      map.off('move', f)
      map.off('resize', f)
    }
  }, [ready])
  useEffect(() => {
    if (!focus && !layersOpen) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (layersOpen) setLayersOpen(false)
      else clear()
    }
    const down = (e: PointerEvent) => {
      if (layersOpen && !layersRef.current?.contains(e.target as Node)) setLayersOpen(false)
    }
    addEventListener('keydown', key)
    addEventListener('pointerdown', down, true)
    return () => {
      removeEventListener('keydown', key)
      removeEventListener('pointerdown', down, true)
    }
  }, [focus, layersOpen])
  function reset() {
    const map = mapRef.current
    if (!map) return
    if (tilt) return setTilt(false)
    map.fitBounds(bboxOf(nodes), {
      padding: pad,
      ...lean,
      duration: reduced() ? 0 : 460,
    })
  }
  function toggleFull() {
    const el = wrap.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null
    if (!el) return
    if (document.fullscreenElement) void document.exitFullscreen()
    else if (el.requestFullscreen) void el.requestFullscreen()
    else el.webkitRequestFullscreen?.()
  }

  const tNode = target ? nodes.find((n) => n.id === target) : undefined
  const tEdge = target ? edges.find((e) => e.id === target) : undefined
  const tVillage = tNode?.village_id ? villageBy.get(tNode.village_id) : undefined
  const tCover = tNode?.village_id ? coverage.get(tNode.village_id) : undefined
  const tStock = tNode?.warehouse_id ? stock.get(tNode.warehouse_id) : undefined
  const maxD = Math.max(1, ...nodes.map(demandOf))
  const movedNames = nodes.filter((n) => offshore.has(n.id)).map((n) => short(n.name))
  const showLabels = layers.labels && labelZoom
  const kindName = (k: string) => (k === 'warehouse' ? 'Warehouse' : k === 'junction' ? 'Road junction' : 'Village')
  const custom = popup && target === focus && focus != null && !!tNode
  const builtIn = tNode ? (
    <>
      <div className="mp-kind">{kindName(tNode.kind)} · synthetic</div>
      <b className="mp-title">{short(tNode.name)}</b>
      {tNode.kind === 'village' && (
        <dl className="mp-dl">
          <dt>Verified demand</dt>
          <dd>{demandOf(tNode)} kits</dd>
          {tCover && (
            <>
              <dt>Planned allocation</dt>
              <dd>
                {tCover.allocated_kits} kits <small>plan, not delivered</small>
              </dd>
              <dt>Unmet in plan</dt>
              <dd className={tCover.unmet_kits ? 'warn' : ''}>{tCover.unmet_kits} kits</dd>
              {!tCover.reachable && (
                <>
                  <dt>Access</dt>
                  <dd className="crit">No open path</dd>
                </>
              )}
            </>
          )}
          {tVillage && (
            <>
              <dt>Contact</dt>
              <dd>{tVillage.contact_status.replaceAll('_', ' ')}</dd>
            </>
          )}
          {tNode.village_id && urgency.get(tNode.village_id) && (
            <>
              <dt>Urgency</dt>
              <dd>{urgency.get(tNode.village_id)}</dd>
            </>
          )}
        </dl>
      )}
      {tStock && (
        <dl className="mp-dl">
          <dt>Stock at plan time</dt>
          <dd>{tStock.inventory_kits} kits</dd>
          <dt>Vehicles</dt>
          <dd>{tStock.vehicle_count}</dd>
        </dl>
      )}
      {tNode.kind === 'junction' && <p className="mp-note">Routing passes through this synthetic junction.</p>}
    </>
  ) : tEdge ? (
    <>
      <div className="mp-kind">Synthetic link · not a real road</div>
      <b className="mp-title">{edgeName(tEdge)}</b>
      <dl className="mp-dl">
        <dt>Status</dt>
        <dd className={tEdge.status === 'closed' ? 'crit' : ''}>{tEdge.status}</dd>
        <dt>Distance</dt>
        <dd>{tEdge.distance_km} km</dd>
        <dt>Travel time</dt>
        <dd>{tEdge.travel_time_min} min</dd>
      </dl>
    </>
  ) : null

  return (
    <div className={'atlas geo ' + className + (full ? ' is-full' : '')} ref={wrap}>
      <div className="atlas-stage geo-stage" aria-label={label} role="group">
        <div className="geo-canvas" ref={box} />
        {!ready && <div className="geo-loading" aria-hidden />}

        {[...els].map(([id, el]) => {
          if (id.startsWith('place:')) {
            if (!layers.places || hiddenPlaces.has(id.slice(6))) return null
            return createPortal(
              <span className="gm-place" title="Real city · Natural Earth">
                <i />
                {id.slice(6)}
              </span>,
              el,
              id,
            )
          }
          const n = byId.get(id)
          if (!n) return null
          const v = n.village_id ? villageBy.get(n.village_id) : undefined
          const cov = n.village_id ? coverage.get(n.village_id) : undefined
          const d = demandOf(n)
          const r = n.kind === 'village' ? 3.5 + Math.sqrt(d / maxD) * 5.5 : 0
          const state =
            n.kind !== 'village'
              ? ''
              : !d
                ? 'none'
                : !cov
                  ? 'open'
                  : !cov.reachable || cov.allocated_kits === 0
                    ? 'unmet'
                    : cov.unmet_kits > 0
                      ? 'partial'
                      : 'covered'
          const frac = cov && cov.verified_demand_kits > 0 ? cov.allocated_kits / cov.verified_demand_kits : null
          const urg = n.village_id ? urgency.get(n.village_id) : undefined
          const lp = labelPos.get(id)
          const on = active != null && (id === active || n.village_id === active || n.warehouse_id === active)
          return createPortal(
            <button
              type="button"
              className={
                'gm gm-' +
                n.kind +
                (state ? ' s-' + state : '') +
                ' c-' +
                (v?.contact_status ?? 'none') +
                (on ? ' on' : '') +
                (hl.has(id) ? ' hl' : '') +
                (offshore.has(id) ? ' offshore' : '')
              }
              style={{
                ['--r' as string]: r + 'px',
                ['--f' as string]: frac ?? 0,
              }}
              aria-label={n.name + ' · ' + n.kind + (d ? ' · ' + d + ' verified kits' : '')}
              onPointerEnter={() => setHover(id)}
              onPointerLeave={() => setHover(null)}
              onFocus={() => setHover(id)}
              onBlur={() => setHover(null)}
              onClick={(e) => {
                e.stopPropagation()
                // pointer presses are resolved in the pointerup handler; this covers keyboard activation
                if (e.detail === 0) pick({ kind: 'node', id: n.id, node: n })
              }}
            >
              {n.kind === 'warehouse' ? (
                <span className="gm-depot">
                  <Warehouse size={13} strokeWidth={2.2} />
                </span>
              ) : n.kind === 'junction' ? (
                <span className="gm-junction" />
              ) : (
                <span className="gm-dot">
                  {frac != null && <span className="gm-cover" />}
                  {urg === 'critical' && <span className="gm-urg" title="Critical urgency" />}
                </span>
              )}
              {showLabels && n.kind !== 'junction' && (!hiddenLabels.has(id) || on) && (
                <span
                  className={'gm-label ' + (lp?.anchor ?? 'start')}
                  style={{
                    ['--dx' as string]: (lp?.dx ?? 12) + 'px',
                    ['--dy' as string]: (lp?.dy ?? 4) + 'px',
                  }}
                >
                  {short(n.name)}
                  {n.kind === 'village' && d > 0 && <em>{d}</em>}
                </span>
              )}
            </button>,
            el,
            id,
          )
        })}

        {target && (tNode || tEdge) && (
          <div
            ref={tipRef}
            className={'map-pop glass-pop' + (focus === target ? ' pinned' : '')}
            role={focus === target ? 'dialog' : 'tooltip'}
            aria-label={tNode ? tNode.name : 'Road details'}
            style={{ left: 0, top: 0 }}
          >
            {focus === target && (
              <button className="mp-x" aria-label="Close details" onClick={clear}>
                <X size={13} />
              </button>
            )}
            {custom ? popup : builtIn}
            {tNode?.rec && (
              <p className="mp-note">
                Drawn inland for legibility. Recorded synthetic position {tNode.rec[1]}°, {tNode.rec[0]}° is just
                offshore of the real coastline.
              </p>
            )}
          </div>
        )}

        <MapModeSwitch mode="terrain" set={onMode} />

        <div className="map-dock" ref={layersRef}>
          <div className="atlas-ctl glass-pop" role="toolbar" aria-label="Map view" aria-orientation="vertical">
            <button
              data-tip="Zoom in"
              aria-label="Zoom in"
              onClick={() => mapRef.current?.zoomIn({ duration: reduced() ? 0 : 300 })}
            >
              <Plus size={15} />
            </button>
            <button
              data-tip="Zoom out"
              aria-label="Zoom out"
              onClick={() => mapRef.current?.zoomOut({ duration: reduced() ? 0 : 300 })}
            >
              <Minus size={15} />
            </button>
            <i className="dock-sep" aria-hidden />
            <button data-tip="Reset view" aria-label="Reset view" onClick={reset}>
              <RotateCcw size={14} />
            </button>
            <button
              data-tip="3D perspective"
              aria-label="3D perspective"
              aria-pressed={tilt}
              onClick={() => setTilt(!tilt)}
            >
              <Box size={15} />
            </button>
            <button
              data-tip={full ? 'Exit full screen' : 'Full screen'}
              aria-label={full ? 'Exit full screen' : 'Full screen'}
              onClick={toggleFull}
            >
              {full ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            <i className="dock-sep" aria-hidden />
            <button
              data-tip="Map layers"
              aria-label="Map layers"
              aria-expanded={layersOpen}
              aria-pressed={layersOpen}
              aria-controls="map-layers"
              onClick={() => setLayersOpen(!layersOpen)}
            >
              <Layers size={15} />
            </button>
          </div>
          {layersOpen && (
            <div className="atlas-layers glass-pop" id="map-layers" role="group" aria-labelledby="map-layers-h">
              <div className="ml-h" id="map-layers-h">
                Map layers
              </div>
              {(
                [
                  ['terrain', 'Terrain shading', 'Real elevation'],
                  ['places', 'Real cities', 'Natural Earth'],
                  ['roads', 'Synthetic links', 'Illustrative network'],
                  ['routes', run || ghost ? 'Planned routes' : '', 'From the plan'],
                  ['labels', 'Labels', ''],
                ] as [keyof typeof layers, string, string][]
              )
                .filter(([, t]) => t)
                .map(([k, t, sub]) => (
                  <label key={k} className="ml-row">
                    <span>
                      {t}
                      {sub && <small>{sub}</small>}
                    </span>
                    <input
                      type="checkbox"
                      role="switch"
                      className="switch"
                      checked={layers[k]}
                      onChange={(e) => setLayers({ ...layers, [k]: e.target.checked })}
                    />
                  </label>
                ))}
            </div>
          )}
        </div>

        <details className="geo-legend-wrap">
          <summary className="glass-pop">Legend</summary>
          <div className="atlas-legend geo-legend glass" aria-label="Map legend">
            <div>
              <b>Synthetic network</b>
              <span>
                <i className="lg-v" /> Village · size = verified kits
              </span>
              {run && (
                <span>
                  <i className="lg-cov" /> Plan coverage: full · partial · none
                </span>
              )}
              <span>
                <i className="lg-s" /> Contact unverified
              </span>
              <span>
                <i className="lg-w" /> Warehouse
              </span>
              <span>
                <i className="lg-road" /> Synthetic link · illustrative, not a real road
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
            <div>
              <b>Real geography</b>
              <span>
                <i className="lg-coast" /> Coastline · rivers
              </span>
              <span>
                <i className="lg-place" /> City
              </span>
            </div>
          </div>
        </details>
        <div className="geo-attrib">
          <span className="geo-off">
            Illustrative synthetic network over real geography. Links are not navigable roads.
            {movedNames.length > 0 && ' ' + movedNames.join(' and ') + ' drawn inland for legibility.'}
          </span>
          <span>Natural Earth · terrain: Mapzen Terrain Tiles (SRTM, GMTED2010 · USGS; ETOPO1 · NOAA)</span>
        </div>
        {overlay}
      </div>
      {inspector && (
        <div className="atlas-inspect" role="status">
          {focus && byId.get(focus) ? (
            <InspectNode p={byId.get(focus)!} v={villageBy.get(byId.get(focus)!.village_id ?? '')} />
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
              Select a place or link to inspect it. The links are an illustrative synthetic network over real geography;
              they are not real roads.
            </>
          )}
        </div>
      )}
      {tables && <AtlasTables nodes={nodes} edges={edges} edgeName={edgeName} pick={pick} />}
    </div>
  )
}

function bboxOf(nodes: NodeRow[]): [[number, number], [number, number]] {
  const lon = nodes.map((n) => n.longitude),
    lat = nodes.map((n) => n.latitude)
  return [
    [Math.min(...lon), Math.min(...lat)],
    [Math.max(...lon), Math.max(...lat)],
  ]
}
