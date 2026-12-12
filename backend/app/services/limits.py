"""Process-local caps for solver and model calls.

A second worker process has its own counters. This does not coordinate across
machines or across Uvicorn workers.
"""

import threading
from collections.abc import Iterator
from contextlib import contextmanager

from app.errors import ApiError

SOLVE_LIMIT = 2
INFERENCE_LIMIT = 2
_solve_slots = threading.BoundedSemaphore(SOLVE_LIMIT)
_inference_slots = threading.BoundedSemaphore(INFERENCE_LIMIT)


@contextmanager
def solve_slot() -> Iterator[None]:
    _acquire(_solve_slots, "allocation")
    try:
        yield
    finally:
        _solve_slots.release()


@contextmanager
def inference_slot() -> Iterator[None]:
    _acquire(_inference_slots, "extraction")
    try:
        yield
    finally:
        _inference_slots.release()


def _acquire(pool: threading.BoundedSemaphore, kind: str) -> None:
    if not pool.acquire(blocking=False):
        raise ApiError(
            429,
            "busy",
            (
                f"This process is already running the maximum number of {kind} operations. "
                "The cap is per process and is not shared by extra workers."
            ),
        )
