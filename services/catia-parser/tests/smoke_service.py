"""阶段二服务冒烟测试。

前置：先在另一个终端启动 `python -m app.main serve --port 8710`。
注意：测试会向已打开的 CATIA 会话提交真实解析任务（工作副本，不碰原始件）。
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


def submit(client: httpx.Client, payload: dict) -> dict:
    response = client.post(f"{BASE}/v1/jobs", json=payload, timeout=10)
    if response.status_code != 202:
        raise RuntimeError(f"提交失败 {response.status_code}: {response.text[:300]}")
    return response.json()


def main() -> int:
    with httpx.Client(timeout=20) as client:
        health = client.get(f"{BASE}/v1/health").json()
        record("服务健康接口可用", health["worker"]["workerAlive"],
               f"status={health['status']} version={health['version']}")

        if not PART.is_file():
            record("测试零件存在", False, str(PART))
            return 1

        # 1. 会话探测
        job = submit(client, {"kind": "session"})
        done = wait_job(client, job["id"])
        summary = (done.get("result") or {}).get("summary", {})
        record("会话探测任务成功", done["state"] == "succeeded" and summary.get("connected"),
               f"state={done['state']} release={summary.get('release')}")

        # 2. 真实解析（工作副本）
        before = PART.stat().st_mtime_ns
        job = submit(client, {"kind": "parse", "sourcePath": str(PART), "timeoutSec": 180})
        done = wait_job(client, job["id"], timeout=200)
        result = done.get("result") or {}
        summary = result.get("summary", {})
        record("parse 任务成功", done["state"] == "succeeded",
               f"state={done['state']} error={(done.get('error') or {}).get('code')}")
        record("原生 PMI 全量读取", summary.get("annotationCount") == 40,
               f"annotations={summary.get('annotationCount')} refs={summary.get('geometryRefs')}")
        record("原始文件未被改写",
               result.get("originalFile", {}).get("untouched") is True and PART.stat().st_mtime_ns == before,
               json.dumps(result.get("originalFile", {}), ensure_ascii=False)[:140])
        record("工作副本已关闭", result.get("document", {}).get("workCopyClosed") is True,
               f"owned={result.get('document', {}).get('ownedByService')}")

        # 3. 产物下载
        artifact = client.get(f"{BASE}/v1/jobs/{job['id']}/artifacts/native-model.json")
        ok = artifact.status_code == 200 and len(artifact.content) > 1000
        record("产物接口可下载", ok, f"status={artifact.status_code} bytes={len(artifact.content)}")

        # 4. 能力查询（提交 probe 后）
        probe = submit(client, {"kind": "probe", "sourcePath": str(PART), "timeoutSec": 180})
        done = wait_job(client, probe["id"], timeout=200)
        record("probe 任务成功", done["state"] == "succeeded",
               f"state={done['state']} summary={json.dumps((done.get('result') or {}).get('summary', {}), ensure_ascii=False)[:120]}")
        caps = client.get(f"{BASE}/v1/capabilities")
        record("能力查询接口可用", caps.status_code == 200,
               f"status={caps.status_code}")

        # 5. 排队与取消：一次提交 3 个，立刻取消最后一个
        batch = [submit(client, {"kind": "parse", "sourcePath": str(PART), "timeoutSec": 180})
                 for _ in range(3)]
        cancelled = client.post(f"{BASE}/v1/jobs/{batch[-1]['id']}/cancel").json()
        record("排队任务可取消", cancelled["state"] == "cancelled",
               f"id={cancelled['id']} state={cancelled['state']}")
        for item in batch[:2]:
            finished = wait_job(client, item["id"], timeout=200)
            record("排队任务串行完成", finished["state"] == "succeeded",
                   f"id={item['id'][:8]} state={finished['state']}")

        final = client.get(f"{BASE}/v1/health").json()
        record("结束后无残留文档", final["session"]["openWorkCopies"] == 0,
               f"openWorkCopies={final['session']['openWorkCopies']}")
        print("\n计数器:", json.dumps(final["worker"]["counters"], ensure_ascii=False))

    failed = [name for name, ok, _ in results if not ok]
    print(f"\n结果：{len(results) - len(failed)}/{len(results)} 通过")
    if failed:
        print("失败项:", " / ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
