"""FastAPI 应用装配。

进程模型（对应方案"独立交互式用户会话中的解析进程"）：

    单进程 + 单 worker 线程 + 单 CATIA 实例

uvicorn 只用 1 个进程；多 worker 会让每个进程各持一份 COM，CATIA 会互相抢，
所以 `--workers` 必须保持 1。并发靠队列，不靠多进程。
"""

from __future__ import annotations

import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from ..config import ServiceConfig
from ..core.errors import ParserError
from ..core.session_manager import SessionConfig, SessionManager
from ..core.task_manager import TaskManager
from ..handlers import HANDLERS
from .routes import router

logger = logging.getLogger("catia_parser.api")


def create_app(config: ServiceConfig | None = None) -> FastAPI:
    cfg = config or ServiceConfig.from_env()

    sessions = SessionManager(
        SessionConfig(
            launch=cfg.launch,
            allow_restart=cfg.allow_restart,
            keep_documents_open=cfg.keep_documents_open,
        )
    )
    tasks = TaskManager(
        sessions,
        HANDLERS,
        job_dir=cfg.job_dir,
        max_queue=cfg.max_queue,
        probe_interval_sec=cfg.probe_interval_sec,
    )

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        cfg.job_dir.mkdir(parents=True, exist_ok=True)
        logger.info(
            "CATIA 解析服务启动：jobDir=%s launch=%s concurrency=1",
            cfg.job_dir,
            cfg.launch,
        )
        tasks.start()
        try:
            yield
        finally:
            tasks.stop()
            logger.info("CATIA 解析服务已停止")

    app = FastAPI(
        title="CATIA 原生解析服务",
        version=cfg.version,
        description=(
            "CATIA V5 COM Automation 解析节点。单实例串行、任务队列、工作副本只读解析。"
        ),
        lifespan=lifespan,
    )
    app.state.config = cfg
    app.state.sessions = sessions
    app.state.tasks = tasks
    app.state.started_at = time.time()

    @app.exception_handler(ParserError)
    async def _parser_error(_: Request, exc: ParserError) -> JSONResponse:
        return JSONResponse(status_code=exc.http_status, content={"error": exc.to_dict()})

    app.include_router(router)
    return app


def run(config: ServiceConfig | None = None) -> None:
    import uvicorn

    cfg = config or ServiceConfig.from_env()
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    uvicorn.run(create_app(cfg), host=cfg.host, port=cfg.port, workers=1, log_level="info")
