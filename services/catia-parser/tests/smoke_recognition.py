"""阶段六验收：原生设计提示 + 可配置识别引擎双引擎输入（离线，不依赖 CATIA）。"""
from __future__ import annotations

import hashlib
import json
import shutil
import sys
from copy import deepcopy
from pathlib import Path

HERE = Path(__file__).resolve().parents[1]
CAD = HERE.parents[1] / "backend" / "cad-analysis"
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(CAD))

from app.recognition.adapter import FIELD, inject_native_hints, load_hints, validate_hints  # noqa: E402
from app.recognition.native_hints import build_native_hints, hints_for_snapshot, load_rules  # noqa: E402

PASSED: list[str] = []
FAILED: list[str] = []


def check(name: str, condition: bool, detail: str = "") -> None:
    (PASSED if condition else FAILED).append(name)
    print(("PASS " if condition else "FAIL ") + name + ((" | " + detail) if detail and not condition else ""))


root = HERE.parents[1] / "backend" / "target"
package = json.loads((root / "catia-fusion/A092-0003/unified-manufacturing-package.json").read_text(encoding="utf-8"))
rules = load_rules()
bundle = build_native_hints(package, rules)

check("规则库可加载", rules.get("schemaVersion") == "1.0" and len(rules["rules"]) >= 8)
check("统一数据包生成 26 条提示", len(bundle["hints"]) == 26, str(len(bundle["hints"])))
check("汇总与明细一致", bundle["summary"]["nativeFeatureCount"] == len(bundle["hints"]))
check("解析助手队列与状态一致",
      bundle["summary"]["reviewCount"] == len(bundle["reviewQueue"])
      == sum(1 for h in bundle["hints"] if h["status"] != "EVIDENCE_LINKED"))
check("存在可追溯面证据的提示", bundle["summary"]["linked"] >= 1, json.dumps(bundle["summary"], ensure_ascii=False))

occt_faces = {
    row["engines"]["OCCT_STEP"]["faceId"]
    for row in package["geometryFeatures"]
    if row.get("engines", {}).get("OCCT_STEP", {}).get("status") == "LINKED"
}
linked_rows = [h for h in bundle["hints"] if h["status"] == "EVIDENCE_LINKED"]
weak_rows = [h for h in bundle["hints"] if h["status"] != "EVIDENCE_LINKED"]
check("绑定面全部来自已验证 OCCT 面", all(set(h["evidence"]["faceIds"]) <= occt_faces for h in linked_rows))
check("无面证据的提示不写 faceIds", all(not h["evidence"]["faceIds"] for h in weak_rows))
check("提示候选码来自可配置规则",
      all(h["candidateCodes"] == rules["rules"].get(h["nativeKind"], {}).get("candidateCodes", [])
          for h in bundle["hints"]))

custom = deepcopy(rules)
custom["rules"]["chamfer"]["candidateCodes"] = []
custom_bundle = build_native_hints(package, custom)
check("配置可关闭某类候选编码",
      all(not h["candidateCodes"] for h in custom_bundle["hints"] if h["nativeKind"] == "chamfer"))
check("关闭候选后进入解析助手队列",
      custom_bundle["summary"]["reviewCount"] >= bundle["summary"]["reviewCount"])

projection = hints_for_snapshot(bundle)
check("快照投影为精简结构", "evidence" not in projection["hints"][0] and "faceIds" in projection["hints"][0])

snapshot = {"schemaVersion": "1.0", "faces": [{"id": "S001-F000001", "kind": "plane"}],
            "edges": [], "pmiReferences": [], "primitives": [], "profile": None,
            "axis": {"status": "UNKNOWN"}, "roundTransitions": [], "cavityConnectivity": []}
plain = inject_native_hints(snapshot, None)
check("无提示时快照字段不变", FIELD not in plain and plain == snapshot)
injected = inject_native_hints(snapshot, bundle)
check("有提示时注入新字段", injected.get(FIELD, {}).get("schemaVersion") == "1.0")
check("注入前后快照 hash 不同",
      hashlib.sha256(json.dumps(plain, sort_keys=True).encode()).hexdigest()
      != hashlib.sha256(json.dumps(injected, sort_keys=True).encode()).hexdigest())
check("损坏的提示被拒绝", validate_hints({"schemaVersion": "bad", "hints": [], "policy": {}}) is None)
check("缺失提示文件返回 None", load_hints(HERE / "does-not-exist.json") is None)

node = shutil.which("node")
if not node:
    print("SKIP Node worker 相关验收（找不到 node）")
else:
    from feature_engine import COMPLETE_STATES, JavaScriptWorker, run_plan  # noqa: E402

    worker = JavaScriptWorker(node)
    evidence_faces = sorted({face for h in linked_rows for face in h["evidence"]["faceIds"]})
    probe_snapshot = {
        **injected,
        "faces": [{"id": face_id, "kind": "cylinder", "areaMm2": 12.5,
                   "edgeIds": [], "adjacentFaceIds": [], "parameters": {},
                   "originalFaceIds": [face_id], "materialSide": {"status": "UNKNOWN"}}
                  for face_id in evidence_faces],
    }
    bridge_source = """function recognize(ctx) {
      const hints = ctx.nativeHints();
      const faces = new Map(ctx.faces().map(face => [face.id, face]));
      const rows = [];
      for (const hint of hints.hints) {
        for (const faceId of hint.faceIds) {
          const face = faces.get(faceId);
          if (face) rows.push({nativeFeatureId: hint.nativeFeatureId, faceId: faceId,
            kind: face.kind, areaMm2: face.areaMm2, candidates: hint.candidateCodes});
        }
      }
      return {candidates: [], diagnostics: rows};
    }"""
    status, output = worker.execute(bridge_source, probe_snapshot, {}, {}, compute=lambda op, ids: {"status": "UNKNOWN"})
    check("Node worker 执行双引擎读取算法", status == "OK", status)
    rows = output.get("diagnostics") if isinstance(output, dict) else None
    check("算法同时读到 CATIA 特征与 OCCT 面",
          isinstance(rows, list) and len(rows) >= 1
          and all(row.get("nativeFeatureId") and row.get("faceId") in occt_faces for row in rows),
          json.dumps(rows, ensure_ascii=False)[:300] if rows else str(rows))

    plan_source = """function recognize(ctx) {
      const hints = ctx.nativeHints();
      const faces = new Set(ctx.faces().map(face => face.id));
      const diagnostics = [];
      for (const hint of hints.hints) {
        if (hint.faceIds.some(id => faces.has(id)) && hint.candidateCodes.length) {
          diagnostics.push({code: hint.candidateCodes[0]});
        }
      }
      return {candidates: [], diagnostics: diagnostics.slice(0, 4)};
    }"""
    definition = {
        "code": "SHAFT_NATIVE_HINT_BRIDGE", "name": "原生提示桥接示例", "type": "shaft_native_hint_bridge",
        "enabled": True, "status": "PUBLISHED", "recognitionMode": "AUTO", "version": 1,
        "algorithm": {"language": "javascript", "entry": "recognize", "geometryApiVersion": "1.0",
                      "source": plan_source, "sourceHash": hashlib.sha256(plan_source.encode()).hexdigest()},
        "config": {}, "roles": [{"key": "surface", "acceptedKinds": ["cylinder"], "minCount": 1,
                                 "maxCount": 1, "ownership": "PRIMARY"}],
        "outputs": [{"key": "evidence", "type": "string", "required": False}],
    }

    class FakeGeometry:
        def __init__(self, data):
            self.data = data
            self.computation_calls = 0

        def snapshot(self):
            return deepcopy(self.data)

        def compute(self, operation, ids):
            return {"status": "UNKNOWN"}

    plan = run_plan(FakeGeometry(probe_snapshot), [definition], worker, trial=True)
    execution = next(row for row in plan["executions"] if row["code"] == definition["code"])
    check("引擎主链路接受该示例算法", execution["status"] in COMPLETE_STATES, execution["status"])
    check("引擎输出的诊断码来自双引擎交叉结果",
          bool(execution.get("diagnostics")) and all(d["code"] in {
              code for h in linked_rows for code in h["candidateCodes"]}
              for d in execution["diagnostics"]),
          json.dumps(execution.get("diagnostics"), ensure_ascii=False))

print(f"\n结果：{len(PASSED)} 通过 / {len(FAILED)} 失败")
if FAILED:
    print("失败项：" + "，".join(FAILED))
    sys.exit(1)
