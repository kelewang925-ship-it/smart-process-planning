"""服务侧任务处理器：把 CLI 的采集逻辑接到队列上。

与 CLI 的区别只有三点：
1. 打开的是任务目录里的**工作副本**，不是原始件；
2. 文档开了就必须关（除非用户本来就有同名文档）；
3. 收尾校验原始件 sha256 未变，作为"只读"的证据。
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from .config import _env_bool
from .core.com_manager import CatiaUnavailable
from .core.errors import ExtractionFailedError
from .core.session_manager import OpenedDocument, SessionManager, file_sha256
from .core.task_manager import Job
from .extractors.geometry_diagnostics import GeometryDiagnostics
from .parser import build_model
from .probe import build_report

logger = logging.getLogger("catia_parser.geometry")

def _source_facts(opened: OpenedDocument) -> dict[str, Any]:
    return {
        "path": str(opened.original),
        "workCopy": str(opened.work_copy),
        "exists": opened.original.is_file(),
        "sizeBytes": opened.original.stat().st_size if opened.original.is_file() else None,
        "sha256": opened.original_sha256,
        "openedByParser": True,
        "wasAlreadyOpen": not opened.owned,
    }


def _write_json(path: Path, payload: dict[str, Any]) -> None:
    path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def _export_step(job: Job, opened: OpenedDocument, model: dict[str, Any]) -> bool:
    """采集后顺带导出 STEP，供下游 OCCT 几何链路使用。

    STEP 是增强产物：导出失败只记录 issue，不丢原生 PMI/设计数据。
    原文件始终只读——导出的是已打开的工作副本。
    """
    stp = job.out_dir / "input.stp"
    step = job.out_dir / "input.step"
    try:
        for stale in (stp, step):
            if stale.exists():
                stale.unlink()
        opened.document.export_data(str(stp), "stp")
        if not stp.is_file() or stp.stat().st_size == 0:
            raise ExtractionFailedError("STEP 导出结果为空")
        stp.rename(step)
    except Exception as error:  # noqa: BLE001 - 几何链路可降级，原生数据必须保留
        model.setdefault("issues", []).append({
            "kind": "STEP_EXPORT_FAILED",
            "message": f"{type(error).__name__}: {error}",
        })
        return False
    return True


def _with_work_copy(job: Job, sessions: SessionManager, action, *,
                    diagnostics: GeometryDiagnostics | None = None) -> dict[str, Any]:
    """统一的文档生命周期：开副本 → 采集 → 关文档 → 校验原文件。"""
    if job.source is None:
        raise ExtractionFailedError("任务缺少 sourcePath。")
    job.note("复制并打开工作副本")
    if diagnostics is not None:
        diagnostics.phase("openWorkCopy")
        job.checkpoint()
    opened = sessions.open_work_copy(job.source, job.out_dir, job_id=job.id)
    closed = False
    check: dict[str, Any]
    try:
        if diagnostics is not None:
            diagnostics.phase("prepareGeometry")
            job.checkpoint()
        if not opened.owned:
            job.note("该文档在 CATIA 中原本已打开，归用户所有，服务不会关闭它")
            if job.kind in ("parse", "geometry"):
                raise ExtractionFailedError("CATIA 返回已打开的文档，无法将内存模型绑定到工作副本字节。")
        else:
            job.note(f"已打开工作副本：{opened.work_copy.name}")
        session = sessions.session
        if session is None:
            raise ExtractionFailedError("会话在打开文档后丢失，无法采集数据。")
        result = action(session, opened, _source_facts(opened))
    finally:
        if diagnostics is not None:
            diagnostics.phase("closeDocument")
        closed = sessions.close_document(opened)
        if diagnostics is not None:
            diagnostics.phase("verifyAndRegisterEvidence")
        try:
            check = sessions.verify_original_untouched(opened)
        except OSError as error:  # noqa: BLE001 - 校验失败不覆盖主错误
            check = {"original": str(opened.original), "untouched": None,
                     "error": f"{type(error).__name__}: {error}"}
        job.note("已关闭工作副本" if closed else "未关闭文档（归用户所有或已保持打开）")
        if check.get("untouched") is False:
            job.note("⚠ 原始件 sha256 发生变化")

    result["document"] = {
        "workCopyClosed": closed,
        "ownedByService": opened.owned,
    }
    result["originalFile"] = check
    if job.kind in ("parse", "geometry"):
        if check.get("untouched") is not True or file_sha256(opened.work_copy) != opened.original_sha256:
            raise ExtractionFailedError("原文件或工作副本的摘要变化，无法登记本次证据。")
        result["artifactManifest"] = {
            "schemaVersion": "langworld.catia-acquisition/v1",
            "jobId": job.id,
            "attemptId": job.attempts,
            "sourceSha256": opened.original_sha256,
            "artifacts": {name: {"sha256": file_sha256(job.out_dir / name),
                                 "parents": {"source.CATPart": opened.original_sha256}}
                          for name in result["artifacts"]},
        }
    return result


def handle_parse(job: Job, sessions: SessionManager) -> dict[str, Any]:
    def action(session, opened: OpenedDocument, source: dict[str, Any]) -> dict[str, Any]:
        job.note("采集设计特征与 PMI")
        model = build_model(session, opened.document, source=source)
        job.note("导出 STEP 供 OCCT 几何解析")
        step_exported = _export_step(job, opened, model)
        _write_json(job.out_dir / "native-model.json", model)
        pmi = model.get("pmi", {})
        features = model.get("features", {})
        return {
            "artifacts": ["native-model.json", "input.step"] if step_exported else ["native-model.json"],
            "stepExported": step_exported,
            "summary": {
                "partName": features.get("name"),
                "documentName": model.get("document", {}).get("name"),
                "schemaVersion": model.get("schemaVersion"),
                "annotationCount": pmi.get("counts", {}).get("annotations"),
                "annotationsWithGeometryRefs": pmi.get("counts", {}).get("annotationsWithGeometryRefs"),
                "geometryRefs": pmi.get("counts", {}).get("geometryRefs"),
                "bodyCount": len(features.get("bodies", [])),
                "parameterCount": features.get("parameterCount"),
                "manufacturingSemantics": model.get("manufacturingSemantics", {}).get("summary"),
                "designData": {
                    "sketches": model.get("designData", {}).get("sketches", {}).get("count"),
                    "sketchGeometries": sum(
                        s.get("geometryCount", 0)
                        for s in model.get("designData", {}).get("sketches", {}).get("sketches", [])
                    ),
                    "sketchConstraints": sum(
                        s.get("constraintCount", 0)
                        for s in model.get("designData", {}).get("sketches", {}).get("sketches", [])
                    ),
                    "sketchDimensions": sum(
                        s.get("dimensionCount", 0)
                        for s in model.get("designData", {}).get("sketches", {}).get("sketches", [])
                    ),
                    "shapes": model.get("designData", {}).get("featureTree", {}).get("shapeTotal"),
                    "materialGrade": model.get("designData", {}).get("material", {}).get("grade"),
                },
                "issueCount": len(model.get("issues", [])),
                "catiaRelease": model.get("environment", {}).get("catiaRelease"),
            },
        }

    return _with_work_copy(job, sessions, action)


def handle_probe(job: Job, sessions: SessionManager) -> dict[str, Any]:
    def action(session, opened: OpenedDocument, source: dict[str, Any]) -> dict[str, Any]:
        job.note("采集能力矩阵与 PMI 明细")
        report, pmi_payload = build_report(session, opened.document, source=source)
        _write_json(job.out_dir / "capability-report.json", report)
        _write_json(job.out_dir / "pmi-native.json", pmi_payload)
        rows = report.get("capabilities", {}).get("rows", [])
        return {
            "artifacts": ["capability-report.json", "pmi-native.json"],
            "summary": {
                "catiaRelease": report.get("environment", {}).get("catiaRelease"),
                "capabilitiesAvailable": sum(1 for row in rows if row.get("available") is True),
                "capabilitiesUnavailable": sum(1 for row in rows if row.get("available") is False),
                "capabilitiesPending": sum(1 for row in rows if row.get("available") is None),
                "annotationCount": report.get("pmiSummary", {}).get("annotations"),
                "issueCount": len(report.get("issues", [])),
            },
        }

    return _with_work_copy(job, sessions, action)


def handle_geometry(job: Job, sessions: SessionManager) -> dict[str, Any]:
    """S3.1：全量采集最终实体的面/边几何与原生身份。

    与 `parse` 分开是有意的：测量 165 个面要逐面走 COM（约 2 分钟），
    不能挂在解析主链上拖慢所有任务；需要几何证据时显式发起。
    """

    diagnostics = GeometryDiagnostics(enabled=_env_bool("CATIA_PARSER_GEOMETRY_PROFILE", False), note=job.note)
    reuse_interfaces = _env_bool("CATIA_PARSER_GEOMETRY_REUSE_INTERFACES", False)

    def action(session, opened: OpenedDocument, source: dict[str, Any]) -> dict[str, Any]:
        from .extractors.geometry import extract_native_geometry  # noqa: PLC0415
        from .parser import require_part  # noqa: PLC0415

        job.note("采集原生几何（面/边形心、平面、轴线、构造特征链）")
        payload = extract_native_geometry(session.application, opened.document,
                                          require_part(opened.document), source=source,
                                          reuse_interfaces=reuse_interfaces, diagnostics=diagnostics,
                                          checkpoint=job.checkpoint)
        job.checkpoint()
        diagnostics.phase("writeGeometry")
        _write_json(job.out_dir / "native-geometry.json", payload)
        inventory = payload.get("inventory") or {}
        return {
            "artifacts": ["native-geometry.json"],
            "summary": {
                "partName": (payload.get("source") or {}).get("part"),
                "faceCount": inventory.get("faces"),
                "edgeCount": inventory.get("edges"),
                "faceCentroidCount": inventory.get("facesWithCentroid"),
                "faceAxisCount": inventory.get("facesWithAxis"),
                "geometryDigest": payload.get("geometryDigest"),
                "issueCount": len(payload.get("issues") or []),
            },
        }

    try:
        result = _with_work_copy(job, sessions, action, diagnostics=diagnostics)
        job.checkpoint()
        return result
    finally:
        if diagnostics.enabled:
            logger.info("geometry_profile %s", json.dumps({
                "jobId": job.id, "attempt": job.attempts, "queueMs": job.attempt_queue_ms,
                "reuseInterfaces": reuse_interfaces, **diagnostics.report(),
            }, sort_keys=True))


HANDLERS = {"parse": handle_parse, "probe": handle_probe, "geometry": handle_geometry}


def handle_session(job: Job, sessions: SessionManager) -> dict[str, Any]:
    """只探活，不打开文档。给"检测连接"按钮用。"""
    job.note("探测 CATIA 会话")
    try:
        sessions.ensure()
    except CatiaUnavailable as error:
        # 探测任务的语义是"报告可不可达"，不可达本身不算任务失败。
        job.note(f"CATIA 不可达：{error}")
    health = sessions.health()
    job.note(f"会话状态：{health.get('status')}")
    return {
        "artifacts": [],
        "summary": health,
        "reachable": bool(health.get("connected")),
    }


HANDLERS["session"] = handle_session
