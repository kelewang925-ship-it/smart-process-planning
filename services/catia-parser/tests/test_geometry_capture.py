from __future__ import annotations

import sys
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.errors import JobCancelledError  # noqa: E402
from app.extractors.geometry import GeometryReader, extract_native_geometry  # noqa: E402


class MeasurementDocument:
    def __init__(self):
        self.selection = self.Selection = self
        self.workbench_calls = 0
        self.count = 0

    def clear(self):
        self.count = 0

    def search(self, _query):
        self.count = 2

    def item2(self, _index):
        reference = SimpleNamespace(name="repeated")
        return SimpleNamespace(reference=reference, Reference=reference,
                               type="PlanarFace", value=object())

    Item2 = item2

    def GetWorkbench(self, name):
        assert name == "SPAWorkbench"
        self.workbench_calls += 1
        return self

    def GetMeasurable(self, _reference):
        return SimpleNamespace(Area=0.01, Perimeter=20.5, GeometryName=5, Length=20.5)


class MeasurementApplication:
    def __init__(self):
        self.service_calls = 0

    @property
    def system_service(self):
        self.service_calls += 1
        return self

    def evaluate(self, script, _language, _entrypoint, _args):
        if "oMeas.GetPlane a" in script:
            return "OK\t1\t2\t3\t1\t0\t0\t0\t1\t0"
        if "oMeas.GetCenter a" in script:
            return "ERR\t7\tunsupported"
        return "OK\t4\t5\t6"


def test_reuses_interfaces_for_one_document_and_preserves_geometry():
    app = MeasurementApplication()
    first = MeasurementDocument()
    optimized = extract_native_geometry(app, first, SimpleNamespace(), reuse_interfaces=True)
    assert first.workbench_calls == 1
    assert app.service_calls == 1

    second = MeasurementDocument()
    another_optimized = extract_native_geometry(app, second, SimpleNamespace(), reuse_interfaces=True)
    assert second.workbench_calls == 1
    assert app.service_calls == 2
    assert another_optimized == optimized

    comparison = MeasurementDocument()
    baseline = extract_native_geometry(app, comparison, SimpleNamespace())
    assert comparison.workbench_calls == 4
    assert app.service_calls == 8
    assert optimized == baseline
    assert optimized["faces"][0]["duplicateReference"] is True
    assert optimized["faces"][0]["identityStability"] == "ORDINAL"
    assert optimized["faces"][0]["plane"]["normal"] == [0, 0, 1]
    assert optimized["edges"][0]["measureStatus"] == {"midpoint": "UNAVAILABLE"}


def test_cancellation_after_measurement_does_not_continue_to_other_com_calls():
    app = MeasurementApplication()
    doc = MeasurementDocument()

    def checkpoint():
        if app.service_calls:
            raise JobCancelledError("取消测试")

    reader = GeometryReader(app, doc, checkpoint=checkpoint)
    with pytest.raises(JobCancelledError, match="取消测试"):
        reader.faces()


def test_diagnostics_record_call_failures_and_stage_totals():
    from app.extractors.geometry_diagnostics import GeometryDiagnostics

    diagnostics = GeometryDiagnostics(enabled=True)
    result = extract_native_geometry(MeasurementApplication(), MeasurementDocument(),
                                     SimpleNamespace(), diagnostics=diagnostics, reuse_interfaces=True)
    report = diagnostics.report()
    assert set(report["phases"]) >= {"faceEnumeration", "faceMeasurement", "edgeEnumeration", "edgeMeasurement"}
    assert report["calls"]["SPAWorkbench.GetMeasurable"]["count"] == 4
    assert report["calls"]["Evaluate.GetCenter"]["failed"] == 2
    assert report["calls"]["Evaluate.GetPlane"]["count"] == 2
    assert report["calls"]["Evaluate.GetPlane"]["maxMs"] >= 0
    assert result["inventory"]["edgesWithLength"] == 2
