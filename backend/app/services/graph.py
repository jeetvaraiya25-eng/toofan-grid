"""Open-path reachability. A missing or closed edge is not a road."""

from collections import defaultdict
from uuid import UUID


def reachable_node_ids(edges, warehouse_node_ids: set[UUID]) -> set[UUID]:
    adjacent: dict[UUID, set[UUID]] = defaultdict(set)
    for edge in edges:
        if edge.status != "open":
            continue
        adjacent[edge.from_node_id].add(edge.to_node_id)
        if edge.bidirectional:
            adjacent[edge.to_node_id].add(edge.from_node_id)
    seen: set[UUID] = set()
    stack = list(warehouse_node_ids)
    while stack:
        current = stack.pop()
        if current in seen:
            continue
        seen.add(current)
        stack.extend(adjacent[current] - seen)
    return seen
