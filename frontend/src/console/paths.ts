import type { S } from '../api'

type Edge = { id: string; from: string; to: string; open: boolean; minutes: number; both: boolean }

/**
 * Reconstructs the road path behind a vehicle trip. The allocation model (docs/optimization-model.md)
 * defines travel time as the shortest open path by integer minutes on the run's input snapshot.
 * The API stores the trip, not the path, so this is the same rule applied client-side. When two
 * paths tie, the drawn one is one valid shortest path, which the map legend states.
 */
export function snapshotEdges(run: S['AllocationRun']): Edge[] {
  return run.input_snapshot.edges.map((e) => ({
    id: e.edge_id,
    from: e.from_node_id,
    to: e.to_node_id,
    open: e.status === 'open',
    minutes: e.travel_time_min,
    both: e.bidirectional,
  }))
}

export function liveEdges(network: S['RoadNetwork']): Edge[] {
  return network.edges.map((e) => ({
    id: e.id,
    from: e.from_node_id,
    to: e.to_node_id,
    open: e.status === 'open',
    minutes: e.travel_time_min,
    both: e.bidirectional,
  }))
}

export function shortest(edges: Edge[], from: string, to: string): { nodes: string[]; edges: string[] } | null {
  const adj = new Map<string, { to: string; w: number; id: string }[]>()
  const add = (a: string, b: string, w: number, id: string) => {
    if (!adj.has(a)) adj.set(a, [])
    adj.get(a)!.push({ to: b, w, id })
  }
  for (const e of edges) {
    if (!e.open) continue
    add(e.from, e.to, e.minutes, e.id)
    if (e.both) add(e.to, e.from, e.minutes, e.id)
  }
  const dist = new Map<string, number>([[from, 0]])
  const prev = new Map<string, { node: string; edge: string }>()
  const done = new Set<string>()
  while (true) {
    let u: string | null = null,
      best = Infinity
    for (const [n, d] of dist)
      if (!done.has(n) && d < best) {
        best = d
        u = n
      }
    if (u == null) break
    if (u === to) break
    done.add(u)
    for (const { to: v, w, id } of adj.get(u) ?? []) {
      const nd = best + w
      if (nd < (dist.get(v) ?? Infinity)) {
        dist.set(v, nd)
        prev.set(v, { node: u, edge: id })
      }
    }
  }
  if (!dist.has(to)) return null
  const nodes = [to],
    ids: string[] = []
  let cur = to
  while (cur !== from) {
    const p = prev.get(cur)
    if (!p) return null
    ids.unshift(p.edge)
    nodes.unshift(p.node)
    cur = p.node
  }
  return { nodes, edges: ids }
}

export type TripPath = {
  key: string
  warehouse: string
  village: string
  kits: number
  trips: number
  minutes: number
  nodes: string[]
  edges: string[]
}

export function tripPaths(run: S['AllocationRun']): TripPath[] {
  const edges = snapshotEdges(run)
  const wNode = new Map(run.input_snapshot.warehouses.map((w) => [w.warehouse_id, w.road_node_id]))
  const vNode = new Map(run.input_snapshot.villages.map((v) => [v.village_id, v.road_node_id]))
  return run.vehicle_trips.flatMap((t) => {
    const a = wNode.get(t.warehouse_id),
      b = vNode.get(t.village_id)
    if (!a || !b) return []
    const p = shortest(edges, a, b)
    return p
      ? [
          {
            key: t.warehouse_id + t.village_id,
            warehouse: t.warehouse_id,
            village: t.village_id,
            kits: t.kits,
            trips: t.trips,
            minutes: t.travel_time_min,
            ...p,
          },
        ]
      : []
  })
}
