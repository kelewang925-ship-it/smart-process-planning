"""解析任务队列。

CATIA 是 STA 单实例 COM 对象，所有调用必须在**创建它的线程**里发生，
所以这里只有一个 worker 线程消费队列，并发度恒为 1 —— 这不是性能妥协，
是 COM 的硬约束。多任务靠排队解决（对应方案里"单实例并发=1、多任务=队列"）。

超时的处理要说明白：worker 阻塞在 COM 调用里时，Python 无法安全中断它
（CATIA 弹窗、大模型加载都可能卡住）。因此超时是"标记 + 事后回收"：
定时器先标记 `timed_out`，等 COM 调用真正返回后再判定结果、必要时重建会话。
真正的强制中断只能靠进程级看门狗，属于阶段七。
"""

from __future__ import annotations

import json
import logging
import queue
import threading
import time
import traceback
import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pythoncom

from .errors import (
    JobCancelledError,
    JobTimeoutError,
    ParserError,
    QueueFullError,
)
from .session_manager import SessionManager

logger = logging.getLogger("catia_parser.task")

Handler = Callable[[Any, SessionManager], dict[str, Any]]

TERMINAL_STATES = ("succeeded", "failed", "timeout", "cancelled")


@dataclass
class Job:
    id: str
    kind: str
    source: Path | None
    out_dir: Path
    timeout_sec: float
    max_attempts: int
    options: dict[str, Any] = field(default_factory=dict)
    state: str = "queued"
    attempts: int = 0
    created_at: float = field(default_factory=time.time)
    started_at: float | None = None
    finished_at: float | None = None
    progress: list[str] = field(default_factory=list)
    result: dict[str, Any] | None = None
    error: dict[str, Any] | None = None
    timed_out: bool = False
    cancel_requested: bool = False
    enqueued_at: float = field(default_factory=time.monotonic)
    attempt_queue_ms: float | None = None
    attempt_deadline: float | None = None

    def checkpoint(self) -> None:
        """Stop between calls. The STA still owns any call already in progress."""
        if self.cancel_requested:
            raise JobCancelledError("任务在运行中被取消")
        if self.timed_out or (self.attempt_deadline is not None and time.monotonic() >= self.attempt_deadline):
            raise JobTimeoutError(
                f"任务超过 {self.timeout_sec:.0f}s 未完成，已标记超时。",
                detail={"timeoutSec": self.timeout_sec, "attempts": self.attempts},
            )

    def note(self, message: str) -> None:
        self.progress.append(f"{time.strftime('%H:%M:%S')} {message}")
        if len(self.progress) > 50:
            del self.progress[:-50]

    def duration(self) -> float | None:
        if self.started_at is None:
            return None
        end = self.finished_at or time.time()
        return round(end - self.started_at, 3)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "kind": self.kind,
            "state": self.state,
            "source": str(self.source) if self.source else None,
            "outDir": str(self.out_dir),
            "attempts": self.attempts,
            "maxAttempts": self.max_attempts,
            "timeoutSec": self.timeout_sec,
            "createdAt": self.created_at,
            "startedAt": self.started_at,
            "finishedAt": self.finished_at,
            "durationSec": self.duration(),
            "progress": list(self.progress),
            "result": self.result,
            "error": self.error,
        }


class TaskManager:
    def __init__(
        self,
        sessions: SessionManager,
        handlers: dict[str, Handler],
        *,
        job_dir: Path,
        max_queue: int = 32,
        probe_interval_sec: float = 30.0,
    ) -> None:
        self.sessions = sessions
        self.handlers = handlers
        self.job_dir = job_dir
        self.max_queue = max_queue
        self.probe_interval_sec = probe_interval_sec

        self._jobs: dict[str, Job] = {}
        self._order: list[str] = []
        self._queue: queue.Queue[str] = queue.Queue()
        self._lock = threading.Lock()
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._current: str | None = None
        self._last_probe = 0.0
        self._counters = {
            "submitted": 0,
            "succeeded": 0,
            "failed": 0,
            "timedOut": 0,
            "cancelled": 0,
            "retried": 0,
        }

    # ---------------- 生命周期 ----------------

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="catia-worker", daemon=True)
        self._thread.start()
        logger.info("worker 线程已启动")

    def stop(self, timeout: float = 10.0) -> None:
        self._stop.set()
        if self._thread:
            self._thread.join(timeout=timeout)
        logger.info("worker 线程已停止，关闭残留文档 %d 个", self.sessions.close_all())

    # ---------------- 提交与查询 ----------------

    def submit(
        self,
        *,
        kind: str,
        source: Path | None,
        out_dir: Path | None = None,
        options: dict[str, Any] | None = None,
        timeout_sec: float = 300.0,
        max_attempts: int = 2,
    ) -> Job:
        if kind not in self.handlers:
            raise ValueError(f"未知任务类型：{kind}")
        with self._lock:
            pending = sum(1 for job_id in self._order if self._jobs[job_id].state == "queued")
            if pending >= self.max_queue:
                raise QueueFullError(
                    f"解析队列已满（{pending} 个排队中），请稍后重试。",
                    detail={"maxQueue": self.max_queue},
                )
        job_id = uuid.uuid4().hex[:16]
        job = Job(
            id=job_id,
            kind=kind,
            source=source,
            out_dir=out_dir or (self.job_dir / job_id),
            timeout_sec=timeout_sec,
            max_attempts=max_attempts,
            options=options or {},
        )
        with self._lock:
            self._jobs[job.id] = job
            self._order.append(job.id)
            self._counters["submitted"] += 1
            if len(self._order) > 200:
                self._prune_locked()
        job.note(f"任务入队（{kind}）")
        self._queue.put(job.id)
        self._persist(job)
        return job

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            return self._jobs.get(job_id)

    def list_jobs(self, limit: int = 20) -> list[Job]:
        with self._lock:
            ids = self._order[-limit:]
            return [self._jobs[job_id] for job_id in reversed(ids) if job_id in self._jobs]

    def cancel(self, job_id: str) -> Job:
        with self._lock:
            job = self._jobs.get(job_id)
            if job is None:
                raise KeyError(job_id)
            if job.state in TERMINAL_STATES:
                return job
            if job.state == "running":
                job.cancel_requested = True
                job.note("已请求取消，但当前正在 COM 调用中，需等本次调用返回")
                return job
            job.state = "cancelled"
            job.finished_at = time.time()
            job.error = JobCancelledError("任务在排队阶段被取消").to_dict()
            job.note("已取消")
            self._counters["cancelled"] += 1
        self._persist(job)
        return job

    def stats(self) -> dict[str, Any]:
        with self._lock:
            counters = dict(self._counters)
            queued = sum(1 for job in self._jobs.values() if job.state == "queued")
            current = self._current
        return {
            "workerAlive": bool(self._thread and self._thread.is_alive()),
            "currentJob": current,
            "queued": queued,
            "jobsTracked": len(self._jobs),
            "counters": counters,
            "session": self.sessions.cached_health(),
        }

    # ---------------- worker ----------------

    def _run(self) -> None:
        pythoncom.CoInitialize()
        try:
            while not self._stop.is_set():
                try:
                    job_id = self._queue.get(timeout=0.5)
                except queue.Empty:
                    self._idle_probe()
                    continue
                job = self.get(job_id)
                if job is None:
                    continue
                with self._lock:
                    if job.state == "cancelled":
                        continue
                self._execute(job)
        finally:
            try:
                self.sessions.close_all()
            except Exception:  # noqa: BLE001
                logger.warning("关闭残留文档失败", exc_info=True)
            pythoncom.CoUninitialize()

    def _idle_probe(self) -> None:
        """空闲时定期探活，尽早发现 CATIA 退出，而不是等任务失败。"""
        now = time.time()
        if now - self._last_probe < self.probe_interval_sec:
            return
        self._last_probe = now
        try:
            self.sessions.health()
        except Exception:  # noqa: BLE001 - 探活失败不该影响 worker
            logger.debug("空闲探活失败", exc_info=True)

    def _execute(self, job: Job) -> None:
        handler = self.handlers[job.kind]
        with self._lock:
            job.state = "running"
            job.attempts += 1
            job.started_at = job.started_at or time.time()
            job.timed_out = False
            job.attempt_queue_ms = round((time.monotonic() - job.enqueued_at) * 1000, 3)
            self._current = job.id
        job.note(f"开始执行（第 {job.attempts} 次尝试）")
        self._persist(job)

        timer = threading.Timer(job.timeout_sec, self._mark_timeout, args=(job,))
        timer.daemon = True
        job.attempt_deadline = time.monotonic() + job.timeout_sec
        timer.start()

        outcome: dict[str, Any] | None = None
        failure: Exception | None = None
        try:
            outcome = handler(job, self.sessions)
        except BaseException as error:  # noqa: BLE001 - 统一收口，含超时判定
            failure = error
        finally:
            timer.cancel()

        try:
            if job.cancel_requested and failure is None:
                failure = JobCancelledError("任务在运行中被取消")
            if job.timed_out and failure is None:
                failure = JobTimeoutError(
                    f"任务超过 {job.timeout_sec:.0f}s 未完成，已标记超时。",
                    detail={"timeoutSec": job.timeout_sec, "attempts": job.attempts},
                )
            # 超时是"事后判定"：handler 可能已经跑完并产出了结果。
            # 判定完 failure 后再保留结果，运维才能看到文档是否关闭、原始件是否被动过。
            if failure is not None and outcome is not None and job.result is None:
                job.result = outcome
                job.note("保留了超时/失败前已完成的部分结果")
            if failure is not None:
                self._fail(job, failure)
            else:
                self._succeed(job, outcome or {})
        finally:
            with self._lock:
                self._current = None

    def _mark_timeout(self, job: Job) -> None:
        with self._lock:
            if job.state != "running":
                return
            job.timed_out = True
        logger.warning("任务 %s 触发超时标记（%.0fs）", job.id, job.timeout_sec)

    def _succeed(self, job: Job, result: dict[str, Any]) -> None:
        with self._lock:
            job.state = "succeeded"
            job.finished_at = time.time()
            job.result = result
            job.error = None
            self._counters["succeeded"] += 1
        job.note("完成")
        self._persist(job)

    def _fail(self, job: Job, error: BaseException) -> None:
        if isinstance(error, ParserError):
            payload = error.to_dict()
            retryable = error.retryable
            recover = error.recover_session
        else:
            payload = {
                "code": "UNEXPECTED_ERROR",
                "message": f"{type(error).__name__}: {error}",
                "retryable": False,
                "detail": {"traceback": traceback.format_exc()[-1500:]},
            }
            retryable = False
            recover = False

        if job.cancel_requested and payload["code"] != "JOB_CANCELLED":
            payload = {"code": "JOB_CANCELLED", "message": "任务在运行中被取消", "retryable": False, "detail": {}}
            retryable = False

        if retryable and job.attempts < job.max_attempts:
            with self._lock:
                job.state = "queued"
                job.error = {**payload, "willRetry": True}
                self._counters["retried"] += 1
            job.note(f"可重试失败（{payload['code']}），退避后重新入队")
            self._persist(job)
            if recover:
                self._recover_session(job)
            time.sleep(min(2.0 * job.attempts, 5.0))
            job.enqueued_at = time.monotonic()
            self._queue.put(job.id)
            return

        with self._lock:
            job.state = "timeout" if payload["code"] == "JOB_TIMEOUT" else (
                "cancelled" if payload["code"] == "JOB_CANCELLED" else "failed"
            )
            job.finished_at = time.time()
            job.error = payload
            if job.state == "timeout":
                self._counters["timedOut"] += 1
            elif job.state == "cancelled":
                self._counters["cancelled"] += 1
            else:
                self._counters["failed"] += 1
        job.note(f"失败：{payload['code']}")
        self._persist(job)

        if recover:
            self._recover_session(job)

    def _recover_session(self, job: Job) -> None:
        """COM 失效后重建会话；失败只记录，不覆盖任务本身的错误。"""
        try:
            info = self.sessions.recover()
            job.note(f"会话已重建（release={info.get('catiaRelease')}）")
        except Exception as error:  # noqa: BLE001
            job.note(f"会话重建失败：{type(error).__name__}: {error}")

    # ---------------- 辅助 ----------------

    def _persist(self, job: Job) -> None:
        try:
            job.out_dir.mkdir(parents=True, exist_ok=True)
            payload = job.to_dict()
            (job.out_dir / "job.json").write_text(
                json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
            )
        except Exception:  # noqa: BLE001 - 落盘失败不影响任务
            logger.debug("任务落盘失败", exc_info=True)

    def _prune_locked(self) -> None:
        keep = []
        for job_id in self._order:
            job = self._jobs.get(job_id)
            if job is None:
                continue
            if job.state in TERMINAL_STATES and len(self._order) - self._order.index(job_id) > 100:
                self._jobs.pop(job_id, None)
                continue
            keep.append(job_id)
        self._order = keep
