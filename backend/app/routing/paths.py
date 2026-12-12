"""Shortest open paths. Closed and missing edges are not roads. The caller's list is not mutated."""

from dataclasses import dataclass, replace
from uuid import UUID

import networkx as nx


class GraphInputError(ValueError):
    """A road edge breaks a documented numeric rule."""


@dataclass(frozen=True)
class RoadArc:
    edge_id: str
    from_node_id: str
    to_node_id: str
    travel_time_min: int
    distance_km: float
    status: str = "open"
    bidirectional: bool = True


@dataclass(frozen=True)
class Route:
    reachable: bool
    travel_time_min: int | None
    distance_km: float | None
    edge_ids: tuple[str, ...]
    node_ids: tuple[str, ...]


def validate_arcs(arcs: list[RoadArc] | tuple[RoadArc, ...]) -> None:
    for arc in arcs:
        if arc.travel_time_min < 1:
            raise GraphInputError("Travel time must be at least 1 minute.")
        if arc.distance_km <= 0:
            raise GraphInputError("Distance must be greater than 0.")
        if arc.status not in {"open", "closed"}:
            raise GraphInputError("Edge status must be open or closed.")


def with_statuses(arcs: list[RoadArc] | tuple[RoadArc, ...], updates: dict[str, str]) -> list[RoadArc]:
    """Return a copy. The original arcs keep their status."""
    return [replace(arc, status=updates[arc.edge_id]) if arc.edge_id in updates else arc for arc in arcs]


def _graph(arcs: list[RoadArc] | tuple[RoadArc, ...]) -> nx.MultiDiGraph:
    validate_arcs(arcs)
    graph = nx.MultiDiGraph()
    for arc in sorted(arcs, key=lambda item: item.edge_id):
        if arc.status != "open":
            continue
        graph.add_edge(
            arc.from_node_id,
            arc.to_node_id,
            key=arc.edge_id,
            weight=arc.travel_time_min,
            distance=arc.distance_km,
            edge_id=arc.edge_id,
        )
        if arc.bidirectional:
            graph.add_edge(
                arc.to_node_id,
                arc.from_node_id,
                key=arc.edge_id,
                weight=arc.travel_time_min,
                distance=arc.distance_km,
                edge_id=arc.edge_id,
            )
    return graph


def _edge_between(graph: nx.MultiDiGraph, source: str, target: str) -> tuple[str, int, float]:
    best: tuple[int, str, float] | None = None
    for key, data in graph[source][target].items():
        candidate = (int(data["weight"]), str(data["edge_id"]), float(data["distance"]))
        if best is None or candidate < best:
            best = candidate
    assert best is not None
    return best[1], best[0], best[2]


def shortest_route(arcs: list[RoadArc] | tuple[RoadArc, ...], origin: str, destination: str) -> Route:
    if origin == destination:
        return Route(True, 0, 0.0, (), (origin,))
    graph = _graph(arcs)
    if origin not in graph or destination not in graph:
        return Route(False, None, None, (), ())
    try:
        nodes = nx.shortest_path(graph, origin, destination, weight="weight")
    except nx.NetworkXNoPath:
        return Route(False, None, None, (), ())
    edge_ids: list[str] = []
    minutes = 0
    distance = 0.0
    for start, end in zip(nodes, nodes[1:]):
        edge_id, step_minutes, step_distance = _edge_between(graph, start, end)
        edge_ids.append(edge_id)
        minutes += step_minutes
        distance += step_distance
    return Route(True, minutes, distance, tuple(edge_ids), tuple(nodes))


def routes_from_warehouses(
    arcs: list[RoadArc] | tuple[RoadArc, ...],
    warehouse_nodes: dict[str, str],
    village_nodes: dict[str, str],
) -> dict[tuple[str, str], Route]:
    """Map (warehouse_id, village_id) to the shortest open path. Missing paths are unreachable."""
    found: dict[tuple[str, str], Route] = {}
    for warehouse_id, origin in warehouse_nodes.items():
        for village_id, destination in village_nodes.items():
            found[(warehouse_id, village_id)] = shortest_route(arcs, origin, destination)
    return found


def as_uuid(value: UUID | str) -> str:
    return str(value)
