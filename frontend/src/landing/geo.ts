// World space for the landing camera. The procedural storm eye sits at (0, 0).
// The synthetic district from the frozen seed is placed to its north-west, so
// the camera can dive through the eye and arrive over the coast in one move.
import data from '../fixtures/synthetic-allocation.json'

export type Vec = [number, number]
export const allocation = data
const S = 0.32
const EYE_LON = 86.9
const EYE_LAT = 19.55
export const project = (lon: number, lat: number): Vec => [(lon - EYE_LON) * S, (lat - EYE_LAT) * S]

// Stylised coastline: synthetic network, not a survey of real infrastructure.
// Walking the list from south-west to north-east keeps land on the left.
export const coast: Vec[] = (
  [
    [85.2, 19.58],
    [85.45, 19.64],
    [85.66, 19.71],
    [85.8, 19.745],
    [85.95, 19.7],
    [86.1, 19.635],
    [86.26, 19.62],
    [86.37, 19.7],
    [86.46, 19.86],
    [86.53, 20.02],
    [86.61, 20.15],
    [86.67, 20.27],
    [86.72, 20.38],
    [86.82, 20.55],
    [86.98, 20.78],
    [87.2, 21.05],
  ] as Vec[]
).map(([lon, lat]) => project(lon, lat))

export type Node = (typeof data.network.nodes)[number] & { p: Vec; short: string }
export const nodes: Node[] = data.network.nodes.map((n) => ({
  ...n,
  p: project(n.longitude, n.latitude),
  short: n.name.replace('Synthetic ', ''),
}))
export const byId = Object.fromEntries(nodes.map((n) => [n.id, n]))
export const edges = data.network.edges
export const villageNode = (villageId: string) => nodes.find((n) => n.name === villageName(villageId))!
export const warehouseNode = (warehouseId: string) => nodes.find((n) => n.name === warehouseName(warehouseId))!
function villageName(id: string) {
  return data.villages.find((v) => v.id === id)!.name
}
function warehouseName(id: string) {
  return data.original.warehouse_allocations.find((w) => w.warehouse_id === id)!.warehouse_name
}
export const contact = Object.fromEntries(data.villages.map((v) => [v.name, v.contact_status]))

// Region framing (world units) used to fit the district to the screen.
const xs = nodes.map((n) => n.p[0]),
  ys = nodes.map((n) => n.p[1])
export const region = {
  min: [Math.min(...xs), Math.min(...ys)] as Vec,
  max: [Math.max(...xs), Math.max(...ys)] as Vec,
}

// Shortest open path by travel time. The backend's NetworkX routing uses the
// same edge weights; a trip's stored travel time is checked against this in tests.
export function shortestPath(from: string, to: string, closed: Set<string> = new Set()) {
  const dist: Record<string, number> = { [from]: 0 }
  const prev: Record<string, string> = {}
  const todo = new Set(nodes.map((n) => n.id))
  while (todo.size) {
    let u = ''
    for (const id of todo) if (dist[id] !== undefined && (!u || dist[id] < dist[u])) u = id
    if (!u) break
    todo.delete(u)
    if (u === to) break
    for (const e of edges) {
      if (closed.has(e.id)) continue
      const v = e.from_node_id === u ? e.to_node_id : e.to_node_id === u ? e.from_node_id : null
      if (!v || !todo.has(v)) continue
      const alt = dist[u] + e.travel_time_min
      if (dist[v] === undefined || alt < dist[v]) {
        dist[v] = alt
        prev[v] = u
      }
    }
  }
  if (dist[to] === undefined) return null
  const path = [to]
  while (path[0] !== from) path.unshift(prev[path[0]])
  return { path, minutes: dist[to] }
}
