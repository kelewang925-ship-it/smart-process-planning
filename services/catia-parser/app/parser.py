"""原生解析入口：把 CATIA 侧的 设计特征 + PMI 收进统一结构。

与 `probe.py` 的分工：
- `probe.py`  回答"这台机器能读到什么"，产出能力矩阵，给阶段一做结论。
- `parser.py` 回答"这个零件是什么"，产出 native-model.json，供阶段四/五消费。

两者的文档生命周期管理完全一致：只读、不保存、不关用户已打开的文档。
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .core.com_manager import CatiaSession, connect
from .extractors.design_data import extract_design_data
from .extractors.features import extract_part_facts
from .extractors.pmi import extract_pmi
from .semantics.builder import build_semantics

SCHEMA_VERSION = "langworld.catia-native-model/v1"


def _annotation_standard(pmi: dict[str, Any]) -> str:
    """标注集声明的标准（R20 实测只有 `ISO` 这种粗粒度值）。"""
    for item in pmi.get("annotationSets") or []:
        standard = (item or {}).get("standard")
        if standard:
            return str(standard)
    return "ISO 1101"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def environment(session: CatiaSession) -> dict[str, Any]:
    try:
        import pycatia  # noqa: PLC0415 - 仅用于记录版本

        pycatia_version = getattr(pycatia, "__version__", None)
    except Exception:  # noqa: BLE001
        pycatia_version = None
    import platform
    import sys

    return {
        "catiaRelease": session.release,
        "catiaLaunchedByParser": session.launched,
        "catiaFacts": session.facts,
        "python": sys.version.split()[0],
        "pycatia": pycatia_version,
        "os": platform.platform(),
    }


def source_facts(part_path: Path, *, attach: bool, was_open: bool) -> dict[str, Any]:
    exists = part_path.is_file()
    return {
        "path": str(part_path),
        "exists": exists,
        "sizeBytes": part_path.stat().st_size if exists else None,
        "sha256": sha256(part_path) if exists else None,
        "openedByParser": not attach,
        "wasAlreadyOpen": was_open,
    }


def collect(application: Any, part: Any) -> dict[str, Any]:
    """一次性采集设计数据、特征事实与 PMI，避免重复打开/重复枚举。"""
    return {
        "features": extract_part_facts(part),
        "designData": extract_design_data(part),
        "pmi": extract_pmi(application, part),
    }


def require_part(document: Any) -> Any:
    part = getattr(document, "part", None)
    if part is None:
        raise ValueError("当前文档不是 CATPart（PartDocument）。CATProduct 装配尚未支持。")
    return part


def build_model(session: CatiaSession, document: Any, *, source: dict[str, Any]) -> dict[str, Any]:
    """已打开的文档 → native-model。CLI 与服务共用，文档开关由调用方负责。"""
    part = require_part(document)
    data = collect(session.application, part)
    pmi = data["pmi"]
    return {
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": datetime.now(timezone.utc).astimezone().isoformat(),
        "source": source,
        "environment": environment(session),
        "document": {
            "name": getattr(document, "name", None),
            "isPartDocument": True,
        },
        "features": data["features"],
        "designData": data["designData"],
        "pmi": {
            "counts": pmi["counts"],
            "byType": pmi["byType"],
            "annotationSets": pmi["annotationSets"],
            "annotations": pmi["annotations"],
            # 接口尝试统计必须落盘：没有它就无法区分"接口不可用"和"调用方式错误"，
            # S2 的"R20 读不到面位置/轴线"正是因为这段证据被丢弃而误判成硬限制。
            "interfaces": pmi.get("interfaces") or {},
        },
        "manufacturingSemantics": build_semantics(
            pmi,
            part_parameters=data["designData"].get("parameters"),
            standard=_annotation_standard(pmi),
            source={
                "nativeModel": getattr(document, "name", None),
                "engine": "CATIA_COM",
            },
        ),
        "issues": pmi["issues"] + data["designData"]["issues"],
    }


def run_parse(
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
    model: dict[str, Any]

    try:
        if attach:
            document = session.application.active_document
            was_open = True
        else:
            document, was_open = session.open_part(part_path)

        model = build_model(
            session,
            document,
            source=source_facts(part_path, attach=attach, was_open=was_open),
        )
    finally:
        if document is not None and not was_open and not keep_open:
            session.close(document)

    (out_dir / "native-model.json").write_text(
        json.dumps(model, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    return model
