"""阶段七（稳定性测试，离线）：任务队列、取消、重试、恢复、部分结果与清理。

不依赖 CATIA 进程，也不启动 HTTP 服务；用可控假会话和 handler 驱动真实 TaskManager。
"""
from __future__ import annotations

import sys
import tempfile
import threading
import time
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(HERE))

from app.core.errors import CatiaUnavailableError  # noqa: E402
from app.core.task_manager import TERMINAL_STATES, TaskManager  # noqa: E402

RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, ok, detail))
    print(("PASS " if ok else "FAIL ") + name + (("  | " + detail) if detail and not ok else ""))


def wait_terminal(manager: TaskManager, job_ids: list[str], timeout: float = 30.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        jobs = [manager.get(job_id) for job_id in job_ids]
        if all(job is not None and job.state in TERMINAL_STATES for job in jobs):
            return True
        time.sleep(0.02)
    return False


class FakeSessions:
    def __init__(self) -> None:
        self.recoveries = 0
        self.close_calls = 0
        self.unavailable = False

    def cached_health(self) -> dict:
        return {"status": "connected" if not self.unavailable else "disconnected", "connected": not self.unavailable}

    def health(self) -> dict:
        return self.cached_health()

    def ensure(self):
        if self.unavailable:
            raise CatiaUnavailableError("测试会话不可用")
        return object()

    def recover(self) -> dict:
        self.recoveries += 1
        self.unavailable = False
        return {"recovered": True, "catiaRelease": "V5R20", "recoveries": self.recoveries}

    def close_all(self) -> int:
        self.close_calls += 1
        return 0


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="catia-stability-") as scratch:
        root = Path(scratch)
        sessions = FakeSessions()
        state = {"active": 0, "max_active": 0, "starts": [], "gate": threading.Event(), "release": threading.Event()}
        state_lock = threading.Lock()

        def fast(job, manager_sessions):
            with state_lock:
                state["active"] += 1
                state["max_active"] = max(state["max_active"], state["active"])
                state["starts"].append(job.id)
            time.sleep(0.02)
            with state_lock:
                state["active"] -= 1
            return {"ok": True}

        def block(job, manager_sessions):
            with state_lock:
                state["active"] += 1
                state["max_active"] = max(state["max_active"], state["active"])
            state["gate"].set()
            state["release"].wait(timeout=10)
            with state_lock:
                state["active"] -= 1
            return {"ok": True}

        def fail_retry(job, manager_sessions):
            if manager_sessions.recoveries == 0:
                manager_sessions.unavailable = True
                raise CatiaUnavailableError("CATIA 会话在测试中被强制失效")
            return {"ok": True, "afterRecovery": True}

        def fail_fatal(job, manager_sessions):
            raise ValueError("测试用不可重试错误")

        def partial(job, manager_sessions):
            job.result = {"partial": True, "stage": "采集完成但未收尾"}
            raise CatiaUnavailableError("采集后会话失效（测试）")

        def down(job, manager_sessions):
            raise CatiaUnavailableError("测试用 CATIA 不可达")

        handlers = {
            "fast": fast, "block": block, "retry": fail_retry,
            "fatal": fail_fatal, "partial": partial, "down": down,
        }
        manager = TaskManager(sessions, handlers, job_dir=root, max_queue=6, probe_interval_sec=60)
        manager.start()
        try:
            # 1. 并发与 FIFO
            ids = [manager.submit(kind="fast", source=None).id for _ in range(3)]
            check("3 个任务全部终态", wait_terminal(manager, ids))
            check("并发恒为 1", state["max_active"] == 1, f"maxActive={state['max_active']}")
            check("FIFO 执行顺序", state["starts"] == ids)
            check("全部成功", all(manager.get(i).state == "succeeded" for i in ids))

            # 2. 队列满拒绝：阻塞任务占用 worker，填满队列后再提交
            blocker = manager.submit(kind="block", source=None)
            state["gate"].wait(timeout=5)
            queued = [manager.submit(kind="fast", source=None) for _ in range(4)]
            # 3. 取消排队任务（仍在阻塞期间，任务不会被执行）
            cancelled_id = manager.submit(kind="fast", source=None).id
            manager.cancel(cancelled_id)
            check("排队任务取消生效", manager.get(cancelled_id).state == "cancelled",
                  manager.get(cancelled_id).state)
            queued.append(manager.submit(kind="fast", source=None))
            queued.append(manager.submit(kind="fast", source=None))
            try:
                manager.submit(kind="fast", source=None)
                check("队列满被拒绝", False)
            except Exception as error:  # noqa: BLE001
                check("队列满被拒绝", type(error).__name__ == "QueueFullError", type(error).__name__)
            check("队列计数包含排队任务", manager.stats()["queued"] == 6,
                  str(manager.stats()["queued"]))

            manager.cancel(blocker.id)  # 运行中任务：COM 不可中断，等 handler 返回后判定
            state["release"].set()
            all_ids = [blocker.id] + [job.id for job in queued] + [cancelled_id]
            check("取消与正常任务全部终态", wait_terminal(manager, all_ids))
            check("运行中取消在 handler 返回后生效", blocker.state == "cancelled", blocker.state)
            check("被取消任务未执行", cancelled_id not in state["starts"])

            # 4. 可重试错误 + 会话恢复
            retry_job = manager.submit(kind="retry", source=None, max_attempts=2, timeout_sec=30)
            check("重试任务最终成功", wait_terminal(manager, [retry_job.id]) and retry_job.state == "succeeded",
                  retry_job.state)
            check("可重试失败触发会话恢复", sessions.recoveries >= 1, str(sessions.recoveries))
            check("重试计数正确", retry_job.attempts == 2 and manager.stats()["counters"]["retried"] >= 1,
                  f"attempts={retry_job.attempts}")

            # 5. 不可重试错误
            fatal_job = manager.submit(kind="fatal", source=None, max_attempts=3)
            check("不可重试错误不重跑", wait_terminal(manager, [fatal_job.id]) and fatal_job.attempts == 1,
                  f"attempts={fatal_job.attempts} state={fatal_job.state}")
            check("不可重试错误归类 failed", fatal_job.state == "failed"
                  and fatal_job.error["code"] == "UNEXPECTED_ERROR", json_code(fatal_job))

            # 6. 部分结果保留
            partial_job = manager.submit(kind="partial", source=None, max_attempts=1)
            check("失败任务保留部分结果",
                  wait_terminal(manager, [partial_job.id]) and partial_job.state == "failed"
                  and (partial_job.result or {}).get("partial") is True,
                  f"state={partial_job.state} result={partial_job.result}")

            # 7. 降级语义：CATIA 不可达是可重试错误码，调用方可据此转交 STEP 链路
            down_job = manager.submit(kind="down", source=None, max_attempts=1)
            check("CATIA 不可达错误码可识别",
                  wait_terminal(manager, [down_job.id]) and down_job.state == "failed"
                  and (down_job.error or {}).get("code") == "CATIA_SESSION_UNAVAILABLE"
                  and (down_job.error or {}).get("retryable") is True,
                  str(down_job.error))
        finally:
            state["gate"].set()
            state["release"].set()
            manager.stop(timeout=10)

        # 8. 清理与落盘
        check("停止后 worker 不再存活", not manager.stats()["workerAlive"])
        check("停止时关闭残留文档", sessions.close_calls >= 1, str(sessions.close_calls))
        job_files = list(root.glob("*/job.json"))
        check("任务状态全部落盘", len(job_files) >= 10, f"jobFiles={len(job_files)}")
        counters = manager.stats()["counters"]
        check("计数器完整", all(key in counters for key in
                                ("submitted", "succeeded", "failed", "timedOut", "cancelled", "retried")))
        check("任务跟踪数量上限生效", manager.stats()["jobsTracked"] <= 200)

    failed = [name for name, ok, _ in RESULTS if not ok]
    print(f"\n结果：{len(RESULTS) - len(failed)}/{len(RESULTS)} 通过")
    if failed:
        print("失败项：" + " / ".join(failed))
    return 1 if failed else 0


def json_code(job) -> str:
    return str((job.error or {}).get("code"))


if __name__ == "__main__":
    sys.exit(main())
