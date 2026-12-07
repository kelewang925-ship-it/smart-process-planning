"""服务配置。全部可用环境变量覆盖，便于内网部署时改而不动代码。"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def repository_root() -> Path:
    """services/catia-parser/app/config.py → 仓库根。"""
    return Path(__file__).resolve().parents[3]


def _env_bool(name: str, default: bool) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in ("1", "true", "yes", "on")


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.environ[name])
    except (KeyError, ValueError):
        return default


def _env_float(name: str, default: float) -> float:
    try:
        return float(os.environ[name])
    except (KeyError, ValueError):
        return default


@dataclass
class ServiceConfig:
    version: str = "0.2.0"
    host: str = "127.0.0.1"
    port: int = 8710
    job_dir: Path = field(default_factory=lambda: repository_root() / "backend" / "target" / "catia-jobs")

    # CATIA 会话策略。默认最保守：只复用已开实例，绝不擅自拉起或重启。
    launch: bool = False
    allow_restart: bool = False
    keep_documents_open: bool = False

    max_queue: int = 32
    default_timeout_sec: float = 300.0
    default_max_attempts: int = 2
    probe_interval_sec: float = 30.0

    @classmethod
    def from_env(cls) -> ServiceConfig:
        default = cls()
        job_dir = os.environ.get("CATIA_PARSER_JOB_DIR")
        return cls(
            version=os.environ.get("CATIA_PARSER_VERSION", default.version),
            host=os.environ.get("CATIA_PARSER_HOST", default.host),
            port=_env_int("CATIA_PARSER_PORT", default.port),
            job_dir=Path(job_dir) if job_dir else default.job_dir,
            launch=_env_bool("CATIA_PARSER_LAUNCH", default.launch),
            allow_restart=_env_bool("CATIA_PARSER_ALLOW_RESTART", default.allow_restart),
            keep_documents_open=_env_bool("CATIA_PARSER_KEEP_DOCUMENTS", default.keep_documents_open),
            max_queue=_env_int("CATIA_PARSER_MAX_QUEUE", default.max_queue),
            default_timeout_sec=_env_float("CATIA_PARSER_TIMEOUT_SEC", default.default_timeout_sec),
            default_max_attempts=_env_int("CATIA_PARSER_MAX_ATTEMPTS", default.default_max_attempts),
            probe_interval_sec=_env_float("CATIA_PARSER_PROBE_INTERVAL_SEC", default.probe_interval_sec),
        )
