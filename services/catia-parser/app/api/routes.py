"""HTTP 接口层。

约定：
- 接口只负责参数校验、排队、查状态，**绝不直接调用 COM**。
  所有 COM 调用都在 worker 线程里，由 TaskManager 串行执行。
- 任务提交返回 202，客户端拿 jobId 轮询；解析耗时不固定，不做同步接口。
- 产物通过 /v1/jobs/{id}/artifacts/{name} 拉取，名字走白名单，防路径穿越。
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse

from ..core.errors import SourceFileMissingError
from ..core.task_manager import TaskManager
from ..schemas.jobs import (
    CapabilityView,
    HealthView,
    JobSubmitRequest,
    JobView,
    SessionHealthView,
    WorkerView,
)

router = APIRouter()

ALLOWED_ARTIFACTS = {
    "native-model.json",
    "native-geometry.json",
    "capability-report.json",
    "pmi-native.json",
    "job.json",
    "input.step",
}

SOURCE_KINDS = ("parse", "probe", "geometry")


def _tasks(request: Request) -> TaskManager:
    return request.app.state.tasks


def _require_job(request: Request, job_id: str):
    job = _tasks(request).get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail=f"任务不存在：{job_id}")
    return job


@router.post("/v1/jobs", response_model=JobView, status_code=202)
def submit_job(payload: JobSubmitRequest, request: Request) -> JobView:
    config = request.app.state.config
    source: Path | None = None

    if payload.kind in SOURCE_KINDS:
        if not payload.sourcePath:
            raise HTTPException(status_code=400, detail="parse/probe/geometry 任务必须提供 sourcePath")
        source = Path(payload.sourcePath).expanduser()
        if not source.is_absolute():
            raise HTTPException(status_code=400, detail="sourcePath 必须是绝对路径")
        if not source.is_file():
            raise SourceFileMissingError(
                f"原始文件不存在：{source}", detail={"path": str(source)}
            )

    out_dir = Path(payload.outDir).expanduser() if payload.outDir else None
    job = _tasks(request).submit(
        kind=payload.kind,
        source=source,
        out_dir=out_dir,
        options=payload.options,
        timeout_sec=payload.timeoutSec or config.default_timeout_sec,
        max_attempts=payload.maxAttempts or config.default_max_attempts,
    )
    return JobView.from_job(job)


@router.get("/v1/jobs", response_model=list[JobView])
def list_jobs(request: Request, limit: int = 20) -> list[JobView]:
    limit = max(1, min(limit, 100))
    return [JobView.from_job(job) for job in _tasks(request).list_jobs(limit)]


@router.get("/v1/jobs/{job_id}", response_model=JobView)
def get_job(job_id: str, request: Request) -> JobView:
    return JobView.from_job(_require_job(request, job_id))


@router.post("/v1/jobs/{job_id}/cancel", response_model=JobView)
def cancel_job(job_id: str, request: Request) -> JobView:
    job = _require_job(request, job_id)
    if job.state in ("succeeded", "failed", "timeout", "cancelled"):
        return JobView.from_job(job)
    return JobView.from_job(_tasks(request).cancel(job_id))


@router.get("/v1/jobs/{job_id}/artifacts/{name}")
def get_artifact(job_id: str, name: str, request: Request) -> FileResponse:
    job = _require_job(request, job_id)
    if name not in ALLOWED_ARTIFACTS:
        raise HTTPException(status_code=404, detail=f"不允许的产物：{name}")
    path = (job.out_dir / name).resolve()
    if path.parent != job.out_dir.resolve():
        raise HTTPException(status_code=403, detail="非法路径")
    if not path.is_file():
        raise HTTPException(status_code=404, detail=f"产物尚未生成：{name}")
    media_type = "application/octet-stream" if name.endswith(".step") else "application/json"
    return FileResponse(path, media_type=media_type, filename=name)


@router.get("/v1/health", response_model=HealthView)
def health(request: Request) -> HealthView:
    stats = _tasks(request).stats()
    session_raw: dict[str, Any] = stats["session"]
    session = SessionHealthView(
        status=session_raw.get("status", "unknown"),
        connected=bool(session_raw.get("connected")),
        launchedByService=bool(session_raw.get("launchedByService")),
        release=session_raw.get("release"),
        documentsCount=session_raw.get("documentsCount"),
        activeDocument=session_raw.get("activeDocument"),
        openWorkCopies=session_raw.get("openWorkCopies", 0),
        recoveries=session_raw.get("recoveries", 0),
        lastError=session_raw.get("lastError"),
    )
    worker = WorkerView(
        workerAlive=stats["workerAlive"],
        currentJob=stats["currentJob"],
        queued=stats["queued"],
        jobsTracked=stats["jobsTracked"],
        counters=stats["counters"],
    )
    healthy = worker.workerAlive and session.connected
    return HealthView(
        status="ok" if healthy else "degraded",
        service="catia-parser",
        version=request.app.state.config.version,
        uptimeSec=round(time.time() - request.app.state.started_at, 1),
        concurrency=1,
        snapshotAt=time.time(),
        worker=worker,
        session=session,
    )


@router.get("/v1/capabilities", response_model=CapabilityView)
def capabilities(request: Request) -> CapabilityView:
    """最近一次成功的能力探测结果。没有就明确告诉调用方先提交 probe。"""
    for job in _tasks(request).list_jobs(100):
        if job.kind == "probe" and job.state == "succeeded" and job.result:
            return CapabilityView(
                jobId=job.id,
                generatedAt=job.finished_at,
                summary=job.result.get("summary", {}),
                artifacts=job.result.get("artifacts", []),
            )
    raise HTTPException(
        status_code=404,
        detail="还没有成功的能力探测任务，请先提交 kind=probe 的任务。",
    )
