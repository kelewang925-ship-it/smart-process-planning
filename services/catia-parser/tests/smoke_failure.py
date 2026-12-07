"""阶段二异常路径验收：超时标记、会话恢复、源文件缺失降级。

前置：服务已启动。测试会提交一个故意设成 2 秒超时的 parse 任务，
CATIA 调用本身不会被中断，等它返回后判定超时并触发会话重建。
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import httpx

BASE = "http://127.0.0.1:8710"
REPO_ROOT = Path(__file__).resolve().parents[3]
PART = REPO_ROOT / "CATPart" / "A092-0003huosaigan.CATPart"
TERMINAL = {"succeeded", "failed", "timeout", "cancelled"}
results: list[tuple[str, bool, str]] = []


def record(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, ok, detail))
    print(("PASS " if ok else "FAIL ") + name + ("  | " + detail if detail else ""))


def wait_job(client: httpx.Client, job_id: str, timeout: float = 180.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        data = client.get(f"{BASE}/v1/jobs/{job_id}").json()
        if data["state"] in TERMINAL:
            return data
        time.sleep(0.4)
    raise TimeoutError(f"任务 {job_id} 在 {timeout}s 内未结束")


def main() -> int:
    with httpx.Client(timeout=20) as client:
        # 1. 源文件缺失 → 提交阶段就拒绝
        response = client.post(f"{BASE}/v1/jobs", json={
            "kind": "parse", "sourcePath": str(REPO_ROOT / "不存在.CATPart")
        })
        body = response.json()
        code = (body.get("error") or {}).get("code")
        record("源文件缺失被拒绝", response.status_code == 404 and code == "SOURCE_FILE_MISSING",
               f"status={response.status_code} code={code}")

        # 2. 故意超时
        response = client.post(f"{BASE}/v1/jobs", json={
            "kind": "parse", "sourcePath": str(PART),
            "timeoutSec": 2, "maxAttempts": 1,
        })
        if response.status_code != 202:
            record("超时任务可提交", False, response.text[:200])
            return 1
        timed = wait_job(client, response.json()["id"], timeout=180)
        record("超时被正确判定", timed["state"] == "timeout"
               and (timed.get("error") or {}).get("code") == "JOB_TIMEOUT",
               f"state={timed['state']} error={(timed.get('error') or {}).get('code')}")
        record("超时任务仍关闭工作副本",
               (timed.get("result") or {}).get("document", {}).get("workCopyClosed") is True,
               f"result={json.dumps(timed.get('result'), ensure_ascii=False)[:120]}")

        # 3. 超时触发会话恢复后仍可用
        probe = client.post(f"{BASE}/v1/jobs", json={"kind": "session"})
        after = wait_job(client, probe.json()["id"])
        summary = (after.get("result") or {}).get("summary", {})
        record("会话恢复后仍可探测", after["state"] == "succeeded" and summary.get("connected"),
               f"state={after['state']} recoveries={summary.get('recoveries')} release={summary.get('release')}")

        health = client.get(f"{BASE}/v1/health").json()
        record("异常后无残留文档", health["session"]["openWorkCopies"] == 0,
               f"openWorkCopies={health['session']['openWorkCopies']}")

    failed = [name for name, ok, _ in results if not ok]
    print(f"\n结果：{len(results) - len(failed)}/{len(results)} 通过")
    if failed:
        print("失败项:", " / ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
