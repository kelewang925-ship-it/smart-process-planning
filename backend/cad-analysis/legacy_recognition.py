"""Adapter for repository-owned recognizers, preserving their call order and result format."""
from time import perf_counter


class LegacyRecognition:
    def __init__(self, definitions, primitive_count, *, measure_time=False, retired_codes=()):
        self.definitions = definitions
        self.primitive_count = primitive_count
        self.matches = []
        self.skipped = []
        self.results_by_code = {}
        self.elapsed_ms = {}
        self.measure_time = measure_time
        self.retired_codes = frozenset(retired_codes or ())
        self.retired_skipped = set()

    def recognize(self, code, recognizer):
        definition = self.definitions.get(code)
        if not definition:
            return
        if code in self.retired_codes:
            self.retired_skipped.add(code)
            return
        parameters = {field["key"]: field["value"] for field in definition.get("basicInfo", [])}
        first_skipped = len(self.skipped)
        if self.measure_time:
            started = perf_counter()
        recognized = recognizer({**parameters, **definition}, skipped=self.skipped)
        if self.measure_time:
            self.elapsed_ms[code] = self.elapsed_ms.get(code, 0) + (perf_counter() - started) * 1000
        display = {key: definition[key] for key in ("roles", "outputs") if key in definition}
        for row in recognized + self.skipped[first_skipped:]:
            row["definition"].update(display)
        for index, row in enumerate(recognized, start=self.primitive_count + len(self.matches) + 1):
            row["id"] = f"F{index:03}"
        self.matches.extend(recognized)
        self.results_by_code.setdefault(code, []).extend(recognized)
