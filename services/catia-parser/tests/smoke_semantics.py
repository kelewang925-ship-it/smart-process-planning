"""阶段四离线验收：制造语义层。

不依赖 CATIA，用已采集的 pmi-native.json + face-match-report.json 验证：
分类、公差字段、几何绑定、缺失语义不被伪造。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

SERVICE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE_ROOT))

from app.extractors.manufacturing_semantics import build_semantics  # noqa: E402

REPO_ROOT = SERVICE_ROOT.parents[1]
TARGET = REPO_ROOT / "backend" / "target"
PMI_PATH = TARGET / "catia-probe" / "A092-0003" / "pmi-native.json"
MATCH_PATH = TARGET / "catia-fusion" / "A092-0003" / "face-match-report.json"

results: list[tuple[str, bool, str]] = []


def record(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, ok, detail))
    print(("PASS " if ok else "FAIL ") + name + ("  | " + detail if detail else ""))


def main() -> int:
    pmi = json.loads(PMI_PATH.read_text(encoding="utf-8"))
    match = json.loads(MATCH_PATH.read_text(encoding="utf-8"))
    payload = build_semantics(pmi, match_report=match)
    entities = payload["entities"]
    summary = payload["summary"]

    record("实体数与原始标注一致", len(entities) == pmi["counts"]["annotations"] == 40,
           f"entities={len(entities)}")

    expected_types = {"DIMENSION": 17, "SURFACE_ROUGHNESS": 10, "DATUM_SYSTEM": 2,
                      "TEXT_NOTE": 3, "DATUM": 1, "GEOMETRIC_TOLERANCE": 7}
    record("六类语义分类正确", summary["byType"] == expected_types,
           json.dumps(summary["byType"], ensure_ascii=False))

    record("跨类无 UNSPECIFIED 泄漏",
           all(entity["type"] != "UNSPECIFIED" for entity in entities))

    dimensions = [e for e in entities if e["type"] == "DIMENSION"]
    specified = [e for e in dimensions if e["tolerance"]["limitsSpecified"]]
    record("尺寸公差上下偏差只报实测项", len(specified) == 4,
           f"specified={len(specified)} ids={[e['id'] for e in specified]}")
    record("未标注偏差不伪造公差等级",
           all(e["tolerance"].get("toleranceGrade") is None
               for e in dimensions if not e["tolerance"]["limitsSpecified"]))
    record("有偏差的尺寸给出公差带宽度",
           all(e["tolerance"].get("toleranceWidth") is not None
               for e in specified if e["tolerance"].get("lowerDeviation") is not None
               and e["tolerance"].get("upperDeviation") is not None))

    gdt = [e for e in entities if e["type"] == "GEOMETRIC_TOLERANCE"]
    record("形位公差值与公差带均落地",
           all(e["value"] is not None and e["tolerance"]["zoneForm"] for e in gdt),
           f"count={len(gdt)}")
    record("形位公差类型映射正确",
           sorted(e["subType"] for e in gdt) ==
           ["CIRCULARITY", "CIRCULAR_RUNOUT", "CONCENTRICITY", "CONCENTRICITY",
            "CONCENTRICITY", "CONCENTRICITY", "STRAIGHTNESS"],
           ",".join(sorted(e["subType"] for e in gdt)))

    roughness = [e for e in entities if e["type"] == "SURFACE_ROUGHNESS"]
    record("粗糙度参数值读取", all(e["value"] is not None and e["unit"] == "um" for e in roughness),
           f"values={sorted({e['value'] for e in roughness})}")
    record("粗糙度不伪造参数名",
           all(e["tolerance"]["parameter"] == "UNSPECIFIED" for e in roughness))

    datum = [e for e in entities if e["type"] == "DATUM"]
    datum_systems = [e for e in entities if e["type"] == "DATUM_SYSTEM"]
    record("基准字母 A 落地", datum and datum[0].get("datumLabel") == "A",
           f"label={datum[0].get('datumLabel') if datum else None}")
    record("基准系统与基准引用",
           any(e.get("datums") == ["A"] for e in datum_systems),
           f"refs={[e.get('datums') for e in datum_systems]}")
    record("形位公差未给基准时不继承参考框架",
           all(not e.get("datums") for e in gdt))

    record("面级配对绑定 10 条",
           summary["withGeometryFaces"] == 10,
           f"bound={summary['withGeometryFaces']}")
    record("唯一匹配标 VERIFIED",
           summary["validation"].get("VERIFIED") == 10,
           json.dumps(summary["validation"], ensure_ascii=False))
    record("歧义标 AMBIGUOUS 且不写入面",
           all(not e["geometryFaces"] for e in entities
               if e["validation"]["status"] == "AMBIGUOUS"))
    record("合并后保留证据与候选数",
           all("geometryMatch" in e for e in entities),
           f"withMatch={sum('geometryMatch' in e for e in entities)}")

    failed = [name for name, ok, _ in results if not ok]
    print(f"\n结果：{len(results) - len(failed)}/{len(results)} 通过")
    if failed:
        print("失败项:", " / ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
