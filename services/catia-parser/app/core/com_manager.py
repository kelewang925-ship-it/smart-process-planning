"""CATIA V5 COM 连接与文档生命周期。

设计约束（对应《升级CATIA解析方案》阶段一）：

- 只读。探测和解析都不调用 Save / SaveAs，不改动原始文件。
- 不抢用户会话。优先复用已打开的 CATIA 实例；只有显式要求时才启动新实例。
- 不关闭用户手动打开的文档。自己打开的文档在解析结束后关闭，并记录 was_open。
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import pythoncom
import win32com.client

from pycatia.in_interfaces.application import Application


class CatiaUnavailable(RuntimeError):
    """没有可用的 CATIA 会话。"""


@dataclass
class CatiaSession:
    application: Application
    launched: bool = False
    release: int | None = None
    facts: dict[str, Any] = field(default_factory=dict)

    @property
    def raw(self) -> Any:
        return self.application.com_object

    def open_part(self, path: Path) -> tuple[Any, bool]:
        """打开 CATPart，返回 (document, 是否原本就已打开)。"""
        documents = self.application.documents
        before = documents.count
        document = documents.open(path)
        was_open = documents.count == before
        return document, was_open

    def close(self, document: Any) -> None:
        try:
            document.close()
        except Exception:
            pass


def co_initialize() -> None:
    pythoncom.CoInitialize()


def co_uninitialize() -> None:
    pythoncom.CoUninitialize()


def _read_version(session: CatiaSession) -> None:
    """尽量读出 release 与版本字符串；任一失败只记录，不抛断。"""
    try:
        session.release = int(session.application.system_configuration.release)
    except Exception as error:  # noqa: BLE001 - 探测脚本必须记录而不是中断
        session.facts["release_error"] = f"{type(error).__name__}: {error}"

    try:
        service = session.application.system_service
        for key, name in (("catia_version", "CATIA_VERSION"), ("catia_level", "CATIA_LEVEL")):
            try:
                value = service.environ(name)
                if value:
                    session.facts[key] = str(value)
            except Exception:
                continue
    except Exception as error:  # noqa: BLE001
        session.facts["system_service_error"] = f"{type(error).__name__}: {error}"

    session.facts["platform"] = os.name
    session.facts["pid"] = os.getpid()


def connect(*, launch: bool = False) -> CatiaSession:
    """连接 CATIA.Application。

    launch=False 时只复用已运行的实例，避免解析进程擅自拉起 GUI。
    """
    co_initialize()
    session: CatiaSession
    try:
        raw = win32com.client.GetActiveObject("CATIA.Application")
        session = CatiaSession(application=Application(raw), launched=False)
    except Exception as active_error:  # noqa: BLE001
        if not launch:
            raise CatiaUnavailable(
                "未检测到运行中的 CATIA。请先手动打开 CATIA 并载入零件，"
                "或加 --launch 允许解析进程启动 CATIA。"
                f"（GetActiveObject: {type(active_error).__name__}: {active_error}）"
            ) from active_error
        try:
            raw = win32com.client.Dispatch("CATIA.Application")
            session = CatiaSession(application=Application(raw), launched=True)
        except Exception as dispatch_error:  # noqa: BLE001
            raise CatiaUnavailable(
                "无法创建 CATIA COM 实例。请确认 CATIA V5 已安装、当前账号已登录过 CATIA，"
                "且注册表中存在 CATIA.Application。"
                f"（Dispatch: {type(dispatch_error).__name__}: {dispatch_error}）"
            ) from dispatch_error

    _read_version(session)
    return session
