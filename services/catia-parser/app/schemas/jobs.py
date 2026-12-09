"""服务接口的请求/响应模型。

字段一律 camelCase，与 native-model.json、Java 侧 DTO 保持一致，
避免下游再做一层命名转换。
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class JobSubmitRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    sourcePath: str | None = Field(
        None, description="原始 CATPart 在解析节点上的绝对路径；session 任务可省略"
    )
    kind: Literal["parse", "probe", "geometry", "session"] = Field(
        "parse", description="parse=原生模型；probe=能力矩阵；geometry=原生几何；session=仅探活"
    )
    outDir: str | None = Field(None, description="产物目录，缺省为 jobDir/<jobId>")
    jobDir: str | None = Field(None, description="任务根目录，缺省取服务配置")
    timeoutSec: float = Field(300.0, ge=1, le=3600, description="单次尝试超时")
    maxAttempts: int = Field(2, ge=1, le=5, description="可重试错误的最大尝试次数")
    launch: bool | None = Field(None, description="允许服务拉起 CATIA；缺省取服务配置")
    options: dict[str, Any] = Field(default_factory=dict)


class JobView(BaseModel):
    id: str
    kind: str
    state: str
    source: str | None = None
    outDir: str
    attempts: int
    maxAttempts: int
    timeoutSec: float
    createdAt: float
    startedAt: float | None = None
    finishedAt: float | None = None
    durationSec: float | None = None
    progress: list[str] = Field(default_factory=list)
    result: dict[str, Any] | None = None
    error: dict[str, Any] | None = None

    @classmethod
    def from_job(cls, job: Any) -> JobView:
        return cls(**job.to_dict())


class SessionHealthView(BaseModel):
    status: str
    connected: bool
    launchedByService: bool = False
    release: int | None = None
    documentsCount: int | None = None
    activeDocument: str | None = None
    openWorkCopies: int = 0
    recoveries: int = 0
    lastError: str | None = None


class WorkerView(BaseModel):
    workerAlive: bool
    currentJob: str | None = None
    queued: int = 0
    jobsTracked: int = 0
    counters: dict[str, int] = Field(default_factory=dict)


class HealthView(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    version: str
    uptimeSec: float
    concurrency: int
    snapshotAt: float
    worker: WorkerView
    session: SessionHealthView


class CapabilityView(BaseModel):
    jobId: str
    generatedAt: float | None = None
    summary: dict[str, Any] = Field(default_factory=dict)
    artifacts: list[str] = Field(default_factory=list)


class ErrorView(BaseModel):
    code: str
    message: str
    retryable: bool = False
    detail: dict[str, Any] = Field(default_factory=dict)
