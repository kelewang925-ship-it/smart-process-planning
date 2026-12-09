"""CATIA 实例与文档生命周期管理。

阶段二的分工：COM Manager 只负责"连上"，这里负责"会话能不能用、文档什么时候关"。

三条硬约束（对应《升级CATIA解析方案》部署章节）：

1. **原始文件保护**：解析永不打开原始件，只打开任务目录里的工作副本，
   并在任务收尾校验原始件 sha256 未变。
2. **不关用户的文档**：只有自己 `Documents.Open` 新开的文档才关；
   若 CATIA 里本来就有同名文档（计数未变），交给用户，服务不碰。
3. **不擅自重启 CATIA**：会话是 attach 到用户桌面实例的，杀进程会丢用户现场。
   只有 `launched`（服务自己拉起的）且 `allow_restart=True` 时才做受控重启。

⚠️ 所有方法都必须在持有 COM 的那个线程里调用（CATIA 是 STA）。
   API 层的读取一律走 `health()` 的缓存快照，不直接碰 COM。
"""

from __future__ import annotations

import hashlib
import shutil
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from .com_manager import CatiaSession, CatiaUnavailable, connect
from .errors import (
    DocumentOpenFailedError,
    NotPartDocumentError,
    SessionRecoveryError,
    SourceFileMissingError,
    WorkCopyFailedError,
)

WORK_COPY_NAME = "source.CATPart"


def file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


@dataclass
class SessionConfig:
    """会话策略。默认最保守：只复用、不拉起、不重启。"""

    launch: bool = False
    allow_restart: bool = False
    keep_documents_open: bool = False


@dataclass
class OpenedDocument:
    document: Any
    job_id: str
    owned: bool
    work_copy: Path
    original: Path
    original_sha256: str
    opened_at: float = field(default_factory=time.time)

    def summary(self) -> dict[str, Any]:
        return {
            "jobId": self.job_id,
            "name": getattr(self.document, "name", None),
            "workCopy": str(self.work_copy),
            "original": str(self.original),
            "ownedByService": self.owned,
            "openedAt": self.opened_at,
        }


class SessionManager:
    def __init__(self, config: SessionConfig | None = None) -> None:
        self.config = config or SessionConfig()
        self._session: CatiaSession | None = None
        self._documents: dict[str, OpenedDocument] = {}
        self._recoveries = 0
        self._last_error: str | None = None
        self._last_health: dict[str, Any] = {"status": "unknown", "connected": False}

    # ---------------- 会话 ----------------

    @property
    def session(self) -> CatiaSession | None:
        return self._session

    @property
    def launch_count(self) -> int:
        return self._recoveries

    def ensure(self) -> CatiaSession:
        """拿到可用会话；没有就按策略建立。"""
        if self._session is not None:
            return self._session
        try:
            self._session = connect(launch=self.config.launch)
        except CatiaUnavailable as error:
            self._last_error = str(error)
            raise
        try:
            self._last_health = self._build_health()
        except Exception:  # noqa: BLE001 - 健康快照失败不影响主流程
            pass
        return self._session

    def invalidate(self, reason: str) -> None:
        """丢弃 COM 引用，下次 ensure 会重连。不主动退出 CATIA。"""
        self._last_error = reason
        self._session = None

    def recover(self) -> dict[str, Any]:
        """受控恢复：重连；仅在自建实例且允许重启时才会退出再拉起。"""
        previous = self._session
        launched_by_service = bool(previous and previous.launched)
        self.invalidate("recovery")

        if previous is not None and launched_by_service and self.config.allow_restart:
            try:
                previous.application.quit()
            except Exception:  # noqa: BLE001 - 已经崩了就不用再退
                pass
            time.sleep(2.0)

        try:
            self._session = connect(launch=self.config.launch or launched_by_service)
        except CatiaUnavailable as error:
            raise SessionRecoveryError(
                "CATIA 会话恢复失败，需要人工确认 CATIA 是否在交互式会话中运行。",
                detail={"lastError": self._last_error, "cause": str(error)},
            ) from error

        self._recoveries += 1
        self._last_health = self._build_health()
        return {
            "recovered": True,
            "restartedProcess": bool(launched_by_service and self.config.allow_restart),
            "recoveries": self._recoveries,
            "catiaRelease": self._session.release,
        }

    def _build_health(self) -> dict[str, Any]:
        session = self._session
        if session is None:
            return {
                "status": "disconnected",
                "connected": False,
                "launchedByService": False,
                "release": None,
                "documentsCount": None,
                "activeDocument": None,
                "openWorkCopies": len(self._documents),
                "recoveries": self._recoveries,
                "lastError": self._last_error,
            }
        info: dict[str, Any] = {
            "status": "ok",
            "connected": True,
            "launchedByService": session.launched,
            "release": session.release,
            "recoveries": self._recoveries,
            "lastError": self._last_error,
            "openWorkCopies": len(self._documents),
        }
        try:
            info["documentsCount"] = session.application.documents.count
            try:
                info["activeDocument"] = session.application.active_document.name
            except Exception:  # noqa: BLE001 - 没有活动文档是正常状态
                info["activeDocument"] = None
        except Exception as error:  # noqa: BLE001 - COM 引用失效
            info["status"] = "unresponsive"
            info["connected"] = False
            info["lastError"] = f"{type(error).__name__}: {error}"
            self.invalidate(info["lastError"])
        return info

    def health(self) -> dict[str, Any]:
        """健康快照。调用方必须在 COM 线程里，否则只读缓存。"""
        if self._session is not None:
            self._last_health = self._build_health()
        return dict(self._last_health)

    def cached_health(self) -> dict[str, Any]:
        return dict(self._last_health)

    # ---------------- 文档 ----------------

    def open_work_copy(self, original: Path, work_dir: Path, *, job_id: str) -> OpenedDocument:
        """把原始件复制到任务目录再打开，返回可关闭的文档句柄。"""
        original = original.resolve()
        if not original.is_file():
            raise SourceFileMissingError(
                f"原始文件不存在：{original}",
                detail={"path": str(original)},
            )

        try:
            original_sha256 = file_sha256(original)
            work_dir.mkdir(parents=True, exist_ok=True)
            work_copy = work_dir / WORK_COPY_NAME
            shutil.copyfile(original, work_copy)
            if file_sha256(work_copy) != original_sha256:
                raise WorkCopyFailedError("工作副本与原文件摘要不一致。")
        except OSError as error:
            raise WorkCopyFailedError(
                f"生成工作副本失败：{error}",
                detail={"original": str(original), "workDir": str(work_dir)},
            ) from error

        session = self.ensure()
        documents = session.application.documents
        try:
            before = documents.count
            document = documents.open(str(work_copy))
            owned = documents.count != before
        except Exception as error:  # noqa: BLE001
            raise DocumentOpenFailedError(
                f"CATIA 打开文档失败：{type(error).__name__}: {error}",
                detail={"workCopy": str(work_copy), "catiaRelease": session.release},
            ) from error

        try:
            part = document.part
        except Exception as error:  # noqa: BLE001
            if owned:
                self._close_quietly(document)
            raise NotPartDocumentError(
                "当前文档不是 CATPart（PartDocument）。CATProduct 装配阶段二不支持。",
                detail={"document": getattr(document, "name", None), "cause": str(error)},
            ) from error

        if part is None:
            if owned:
                self._close_quietly(document)
            raise NotPartDocumentError(
                "文档缺少 Part 接口，无法解析。",
                detail={"document": getattr(document, "name", None)},
            )

        opened = OpenedDocument(
            document=document,
            job_id=job_id,
            owned=owned,
            work_copy=work_copy,
            original=original,
            original_sha256=original_sha256,
        )
        self._documents[job_id] = opened
        return opened

    def close_document(self, opened: OpenedDocument | None) -> bool:
        """关闭自己打开的文档；用户的文档一律不动。返回是否真的关闭了。"""
        if opened is None:
            return False
        self._documents.pop(opened.job_id, None)
        if self.config.keep_documents_open or not opened.owned:
            return False
        self._close_quietly(opened.document)
        return True

    def close_all(self) -> int:
        closed = 0
        for opened in list(self._documents.values()):
            if self.close_document(opened):
                closed += 1
        self._documents.clear()
        return closed

    @staticmethod
    def _close_quietly(document: Any) -> None:
        try:
            document.close()
        except Exception:  # noqa: BLE001 - 关不掉只记录，不阻断任务
            pass

    # ---------------- 校验 ----------------

    @staticmethod
    def verify_original_untouched(opened: OpenedDocument) -> dict[str, Any]:
        """任务收尾校验原始件没被改写。"""
        after = file_sha256(opened.original)
        return {
            "original": str(opened.original),
            "sha256Before": opened.original_sha256,
            "sha256After": after,
            "untouched": after == opened.original_sha256,
        }
