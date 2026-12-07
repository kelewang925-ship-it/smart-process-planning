"""阶段七（稳定性测试，在线）：对运行中的解析服务做队列压力与排队取消验收。

    python tests/smoke_stability_http.py                # 批量 session 任务（不打开文档）
    python tests/smoke_stability_http.py --with-parse   # 再加真实 parse 任务阻塞队列测取消

不修改服务配置，不接触原始件以外的文件；CATIA 不可用时 --with-parse 会如实报失败。
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import httpx

BASE = "http://127.0.0.1:8710"
REPO_ROOT = Path(__file__).resolve().parents[3]
PART = REPO_ROOT / "CATPart" / "A092-0003huosaigan.CATPart"
TERMINAL = {"succeeded", "failed", "timeout", "cancelled"}
RESULTS: list[tuple[str, bool, str]] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((name, ok, detail))
    print(("PASS " if ok else "FAIL ") + name + (("  | " + detail) if detail and not ok else ""))


def wait_job(client: httpx.Client, job_id: str, timeout: float = 240.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        data = client.get(f"{BASE}/v1/jobs/{job_id}").json()
        if data["state"] in TERMINAL:
            return data
        time.sleep(0.1)
    raise TimeoutError(f"任务 {job_id} 在 {timeout}s 内未结束")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--with-parse", action="store_true", help="追加真实 parse 阻塞与排队取消测试")
    args = parser.parse_args()

    with httpx.Client(timeout=20) as client:
        try:
            health = client.get(f"{BASE}/v1/health").json()
        except httpx.HTTPError as error:
            print(f"FAIL 服务不可达：{error}")
            return 2
        check("服务在线且 worker 存活",
              health["status"] == "ok" and health["worker"]["workerAlive"],
              json.dumps(health, ensure_ascii=False)[:300])
        if health["status"] != "ok":
            print("服务未就绪，跳过在线稳定性测试")
            return 2

        before = health["worker"]["counters"]

        # 1. 批量 session 任务：不打开文档，验证排队顺序、并发与计数
        ids: list[str] = []
        for _ in range(12):
            response = client.post(f"{BASE}/v1/jobs", json={"kind": "session"})
            if response.status_code != 202:
                check("批量任务提交返回 202", False, response.text[:200])
            if response.status_code == 202:
                ids.append(response.json()["id"])
        check("12 个任务全部提交", len(ids) == 12, str(len(ids)))
        if len(ids) != 12:
            return 1

        jobs = [wait_job(client, job_id) for job_id in ids]
        check("全部任务终态为 succeeded", all(job["state"] == "succeeded" for job in jobs),
              json.dumps([job["state"] for job in jobs]))
        ordered = all(jobs[i]["startedAt"] <= jobs[i + 1]["startedAt"] for i in range(len(jobs) - 1))
        check("任务按提交顺序启动（FIFO）", ordered)
        overlaps = [
            (jobs[i]["id"], jobs[i + 1]["id"])
            for i in range(len(jobs) - 1)
            if jobs[i + 1]["startedAt"] < jobs[i]["finishedAt"]
        ]
        check("并发恒为 1（无执行时间重叠）", not overlaps, json.dumps(overlaps, ensure_ascii=False)[:200])

        after = client.get(f"{BASE}/v1/health").json()["worker"]["counters"]
        check("提交与成功计数器递增",
              after["submitted"] - before["submitted"] >= 12
              and after["succeeded"] - before["succeeded"] >= 12,
              f"submitted +{after['submitted'] - before['submitted']}, succeeded +{after['succeeded'] - before['succeeded']}")

        artifact = client.get(f"{BASE}/v1/jobs/{ids[0]}/artifacts/job.json")
        check("任务状态产物可下载", artifact.status_code == 200
              and artifact.json()["id"] == ids[0], str(artifact.status_code))

        # 2. 可选：真实 parse 阻塞 worker，验证排队任务的取消
        if args.with_parse:
            if not PART.is_file():
                check("测试 CATPart 存在", False, str(PART))
            else:
                parse = client.post(f"{BASE}/v1/jobs", json={
                    "kind": "parse", "sourcePath": str(PART), "timeoutSec": 300, "maxAttempts": 1,
                })
                check("parse 任务可提交", parse.status_code == 202, parse.text[:200])
                if parse.status_code == 202:
                    parse_id = parse.json()["id"]
                    deadline = time.time() + 20
                    while time.time() < deadline:
                        if client.get(f"{BASE}/v1/jobs/{parse_id}").json()["state"] == "running":
                            break
                        time.sleep(0.1)
                    queued_ids: list[str] = []
                    for _ in range(3):
                        queued = client.post(f"{BASE}/v1/jobs", json={"kind": "session"})
                        if queued.status_code == 202:
                            queued_ids.append(queued.json()["id"])
                    snapshot = client.get(f"{BASE}/v1/health").json()["worker"]
                    check("parse 执行期间有任务排队", snapshot.get("queued", 0) >= 1,
                          f"queued={snapshot.get('queued')} current={snapshot.get('currentJob')}")
                    if len(queued_ids) >= 2:
                        cancelled = client.post(f"{BASE}/v1/jobs/{queued_ids[-1]}/cancel")
                        check("排队任务可被取消", cancelled.status_code == 200
                              and cancelled.json()["state"] == "cancelled", cancelled.text[:200])
                    else:
                        check("排队任务可被取消", False, "排队任务不足")
                    parse_result = wait_job(client, parse_id)
                    check("阻塞的 parse 任务完成", parse_result["state"] == "succeeded",
                          f"state={parse_result['state']} error={parse_result.get('error')}")
                    for queued_id in queued_ids:
                        wait_job(client, queued_id)
                    check("取消后其余排队任务完成", all(
                        client.get(f"{BASE}/v1/jobs/{q}").json()["state"] == "succeeded"
                        for q in queued_ids[:-1]))
                    check("parse 产物可下载", client.get(
                        f"{BASE}/v1/jobs/{parse_id}/artifacts/native-model.json").status_code == 200)

        final = client.get(f"{BASE}/v1/health").json()
        check("测试后无残留文档", final["session"]["openWorkCopies"] == 0,
              f"openWorkCopies={final['session']['openWorkCopies']}")
        check("测试后服务仍健康", final["status"] == "ok", final["status"])

    failed = [name for name, ok, _ in RESULTS if not ok]
    print(f"\n结果：{len(RESULTS) - len(failed)}/{len(RESULTS)} 通过")
    if failed:
        print("失败项：" + " / ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
