"""阶段一：本机 CATIA COM 能力探测。

产出两份文件：
  capability-report.json  环境、版本、能力矩阵、特征树概览
  pmi-native.json         原生 PMI 标注明细与关联几何引用

只读，不保存、不改模型。要拿"这个零件是什么"请用 `main.py parse`。
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .core.capability import build_matrix
from .core.com_manager import CatiaSession, connect
from .parser import SCHEMA_VERSION as MODEL_SCHEMA_VERSION
from .parser import collect, environment, require_part, source_facts

SCHEMA_VERSION = "langworld.catia-native-probe/v1"


def build_report(
    session: CatiaSession, document: Any, *, source: dict[str, Any]
) -> tuple[dict[str, Any], dict[str, Any]]:
    """已打开的文档 → (capability-report, pmi-native)。文档开关由调用方负责。"""
    part = require_part(document)
    data = collect(session.application, part)
    pmi = data["pmi"]

    report = {
        "schemaVersion": SCHEMA_VERSION,
        "modelSchemaVersion": MODEL_SCHEMA_VERSION,
        "generatedAt": datetime.now(timezone.utc).astimezone().isoformat(),
        "source": source,
        "environment": environment(session),
        "document": {
            "name": getattr(document, "name", None),
            "isPartDocument": True,
        },
        "part": data["features"],
        "designDataSummary": {
            "parameters": data["designData"]["parameters"]["count"],
            "sketches": data["designData"]["sketches"]["count"],
            "shapes": data["designData"]["featureTree"]["shapeTotal"],
        },
        "capabilities": build_matrix(
            session.release, pmi["interfaces"], pmi["counts"], design=data["designData"]
        ),
        "pmiSummary": {
            **pmi["counts"],
            "byType": pmi["byType"],
        },
        "issues": pmi["issues"] + data["designData"]["issues"],
    }
    pmi_payload = {
        "schemaVersion": SCHEMA_VERSION,
        "source": source,
        "counts": pmi["counts"],
        "byType": pmi["byType"],
        "annotationSets": pmi["annotationSets"],
        "annotations": pmi["annotations"],
        "interfaces": {
            key: {"succeeded": value.succeeded, "failed": value.failed,
                  "firstError": value.first_error}
            for key, value in pmi["interfaces"].items()
        },
        "issues": pmi["issues"],
    }
    return report, pmi_payload


def run_probe(
    part_path: Path,
    out_dir: Path,
    *,
    launch: bool = False,
    attach: bool = False,
    keep_open: bool = False,
) -> dict[str, Any]:
    session = connect(launch=launch)
    out_dir.mkdir(parents=True, exist_ok=True)

    was_open = False
    document = None
    report: dict[str, Any]
    pmi_payload: dict[str, Any]

    try:
        if attach:
            document = session.application.active_document
            was_open = True
        else:
            document, was_open = session.open_part(part_path)

        report, pmi_payload = build_report(
            session,
            document,
            source=source_facts(part_path, attach=attach, was_open=was_open),
        )
    finally:
        if document is not None and not was_open and not keep_open:
            session.close(document)

    (out_dir / "pmi-native.json").write_text(
        json.dumps(pmi_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    (out_dir / "capability-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return report
