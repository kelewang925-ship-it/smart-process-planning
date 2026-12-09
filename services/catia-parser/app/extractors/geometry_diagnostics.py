"""Optional timings for one geometry attempt. The report contains no model data."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from time import perf_counter
from typing import Any, TypeVar

T = TypeVar("T")


@dataclass
class CallTiming:
    count: int = 0
    failed: int = 0
    total: float = 0.0
    maximum: float = 0.0

    def record(self, elapsed: float, failed: bool) -> None:
        self.count += 1
        self.failed += failed
        self.total += elapsed
        self.maximum = max(self.maximum, elapsed)


class GeometryDiagnostics:
    def __init__(self, *, enabled: bool = False, note: Callable[[str], None] | None = None) -> None:
        self.enabled = enabled
        self.note = note
        self._phase: str | None = None
        self._phase_started = 0.0
        self._phases: dict[str, float] = {}
        self._calls: dict[str, CallTiming] = {}

    def phase(self, name: str | None) -> None:
        if self.enabled:
            now = perf_counter()
            if self._phase is not None:
                self._phases[self._phase] = self._phases.get(self._phase, 0.0) + now - self._phase_started
            self._phase = name
            self._phase_started = now

    def progress(self, label: str, position: int, total: int) -> None:
        if self.note is not None and (position == 1 or position == total or position % 25 == 0):
            self.note(f"{label} {position}/{total}")

    def call(self, name: str, action: Callable[[], T], *,
             failed_result: Callable[[T], bool] | None = None) -> T:
        if not self.enabled:
            return action()
        timing = self._calls.setdefault(name, CallTiming())
        started = perf_counter()
        failed = True
        try:
            result = action()
            failed = failed_result is not None and failed_result(result)
            return result
        finally:
            timing.record(perf_counter() - started, failed)

    def report(self) -> dict[str, Any]:
        self.phase(None)
        return {
            "phases": {name: round(elapsed * 1000, 3) for name, elapsed in self._phases.items()},
            "calls": {name: {"count": timing.count, "failed": timing.failed,
                             "totalMs": round(timing.total * 1000, 3),
                             "maxMs": round(timing.maximum * 1000, 3)}
                      for name, timing in self._calls.items()},
        }
