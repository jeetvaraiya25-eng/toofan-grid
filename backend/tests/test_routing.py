"""NetworkX paths on the synthetic seed graph and on small constructed graphs."""

import pytest

from app.routing.paths import GraphInputError, RoadArc, routes_from_warehouses, shortest_route, with_statuses
from app.seed import EDGES, JUNCTION_NODE_ID, _edge_id, _village_node_id, _warehouse_node_id


def _seed_arcs(closed: set[str] | None = None) -> list[RoadArc]:
    closed = closed or set()
    arcs = []
    for number, origin, destination, distance_km, minutes in EDGES:
        edge_id = str(_edge_id(number))
        arcs.append(
            RoadArc(
                edge_id=edge_id,
                from_node_id=str(origin),
                to_node_id=str(destination),
                travel_time_min=minutes,
                distance_km=distance_km,
                status="closed" if edge_id in closed else "open",
                bidirectional=True,
            )
        )
    return arcs


def test_shortest_route_and_bridge_isolation_on_the_seed_graph():
    arcs = _seed_arcs()
    origin = str(_warehouse_node_id(1))
    ratna = str(_village_node_id(1))
    belpadia = str(_village_node_id(3))
    direct = shortest_route(arcs, origin, ratna)
    assert direct.reachable is True
    assert direct.travel_time_min == 40
    assert str(_edge_id(1)) in direct.edge_ids
    assert str(_edge_id(5)) in direct.edge_ids

    blocked = with_statuses(arcs, {str(_edge_id(5)): "closed"})
    assert arcs[4].status == "open"
    alternate = shortest_route(blocked, origin, ratna)
    assert alternate.reachable is True
    assert alternate.travel_time_min == 53
    assert str(_edge_id(5)) not in alternate.edge_ids
    assert str(_edge_id(15)) in alternate.edge_ids

    reopened = with_statuses(blocked, {str(_edge_id(5)): "open"})
    assert shortest_route(reopened, origin, ratna).travel_time_min == 40

    bridge = shortest_route(arcs, origin, belpadia)
    assert str(_edge_id(14)) in bridge.edge_ids
    isolated = shortest_route(with_statuses(arcs, {str(_edge_id(14)): "closed"}), origin, belpadia)
    assert isolated.reachable is False
    assert isolated.edge_ids == ()


def test_parallel_edges_select_the_faster_edge_id():
    arcs = [
        RoadArc("slow", "a", "b", 12, 4),
        RoadArc("fast", "a", "b", 5, 4),
    ]
    route = shortest_route(arcs, "a", "b")
    assert route.edge_ids == ("fast",)
    assert route.travel_time_min == 5


def test_disconnected_graph_and_invalid_input():
    arcs = [RoadArc("e", "a", "b", 5, 1)]
    assert shortest_route(arcs, "a", "c").reachable is False
    with pytest.raises(GraphInputError):
        shortest_route([RoadArc("e", "a", "b", 0, 1)], "a", "b")
    with pytest.raises(GraphInputError):
        shortest_route([RoadArc("e", "a", "b", 5, 0)], "a", "b")


def test_hypothetical_overlay_does_not_change_the_operational_list():
    arcs = _seed_arcs()
    before = [arc.status for arc in arcs]
    routes_from_warehouses(
        with_statuses(arcs, {str(_edge_id(14)): "closed"}),
        {"w": str(_warehouse_node_id(1))},
        {"belpadia": str(_village_node_id(3))},
    )
    assert [arc.status for arc in arcs] == before
    assert JUNCTION_NODE_ID
