"""阶段五离线验收：统一零件制造数据包。

不依赖 CATIA，验证 12 个数据模块、213 面映射、多源冲突与交叉校验。
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

SERVICE_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SERVICE_ROOT))

from app.fusion.unified_package import build_package, run_fuse  # noqa: E402

REPO_ROOT = SERVICE_ROOT.parents[1]
TARGET = REPO_ROOT / "backend" / "target"
OCCT_RESULT = (
    TARGET / "cad-analysis" / "ef894fe7a1cff67bdbde9be614f44e8098269eb05e854674caa15aa0ed50fcbf"
    / "7278a010-248a-4321-bbe2-ec38c8981667" / "result.json"
)

results: list[tuple[str, bool, str]] = []


def record(name: str, ok: bool, detail: str = "") -> None:
    results.append((name, ok, detail))
    print(("PASS " if ok else "FAIL ") + name + ("  | " + detail if detail else ""))


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def main() -> int:
    native = load(TARGET / "catia-native/A092-0003/native-model.json")
    semantic = load(TARGET / "catia-semantics/A092-0003/semantic-model.json")
    faces = load(TARGET / "catia-fusion/A092-0003/faces.json")
    match = load(TARGET / "catia-fusion/A092-0003/face-match-report.json")
    occt = load(OCCT_RESULT)

    pkg = build_package(native, semantic, faces, match, occt)

    required = [
        "sourceFile", "parseEngines", "nativeDesignFeatures", "designParameters",
        "geometryFeatures", "manufacturingFeatures", "pmiAnnotations", "geometryMappings",
        "materialInformation", "dataConflicts", "unresolvedItems", "validationResults",
    ]
    record("12 个数据模块齐备", all(key in pkg for key in required),
           f"missing={[k for k in required if k not in pkg]}")

    record("双引擎来源管理", [e["id"] for e in pkg["parseEngines"]] == ["CATIA_COM", "OCCT_STEP"])
    record("CATIA 特征与参数", len(pkg["nativeDesignFeatures"]) == 26
           and len(pkg["designParameters"]) == 318,
           f"features={len(pkg['nativeDesignFeatures'])} params={len(pkg['designParameters'])}")
    record("OCCT 几何与加工特征", len(pkg["geometryFeatures"]) == 213
           and len(pkg["manufacturingFeatures"]) == 210,
           f"geo={len(pkg['geometryFeatures'])} mf={len(pkg['manufacturingFeatures'])}")
    record("PMI 语义实体", len(pkg["pmiAnnotations"]) == 40)

    stats = pkg["geometryMappings"]["summary"]
    record("213 面签名验证通过", stats["faceCount"] == 213 and stats["verifiedPairs"] == 213
           and stats["unverifiedPairs"] == 0, json.dumps(stats, ensure_ascii=False))
    record("统一面 ID 格式", all(f["geometryId"].startswith("GEOMETRY_FACE_")
                              for f in pkg["geometryFeatures"]))
    record("双引擎面 ID 对齐",
           all(f["engines"]["OCCT_STEP"]["faceId"] == f"S001-F{int(f['geometryId'].split('_')[-1]):06d}"
               for f in pkg["geometryFeatures"]))

    pmi_by_id = {item["id"]: item for item in pkg["pmiAnnotations"]}
    record("PMI 几何面写入统一 ID", pmi_by_id["PMI_005"]["geometryIds"]
           == ["GEOMETRY_FACE_027", "GEOMETRY_FACE_028"],
           str(pmi_by_id["PMI_005"]["geometryIds"]))
    record("PMI 关联加工特征", bool(pmi_by_id["PMI_005"].get("manufacturingFeatureIds")),
           str(pmi_by_id["PMI_005"].get("manufacturingFeatureIds")))
    record("歧义 PMI 不绑定面", not pmi_by_id["PMI_001"]["geometryIds"])

    validations = pkg["validationResults"]
    record("交叉验证全为直径类且不误判", validations["summary"]["match"] == 8
           and validations["summary"]["conflict"] == 0,
           json.dumps(validations["summary"], ensure_ascii=False))
    record("STEP 图形 PMI 与 CATIA 语义互补",
           any(v.get("status") == "COMPLEMENTARY" for v in validations["checks"]))
    record("歧义项进入 unresolved", len(pkg["unresolvedItems"]) == 37,
           f"total={len(pkg['unresolvedItems'])}")
    record("面 ID 未对齐不作为冲突", not pkg["dataConflicts"])

    # CLI 端到端
    out = TARGET / "catia-fusion" / "A092-0003"
    produced = run_fuse(
        TARGET / "catia-native/A092-0003/native-model.json", out,
        semantic_path=TARGET / "catia-semantics/A092-0003/semantic-model.json",
        faces_path=TARGET / "catia-fusion/A092-0003/faces.json",
        match_path=TARGET / "catia-fusion/A092-0003/face-match-report.json",
        occt_result_path=OCCT_RESULT,
    )
    record("统一数据包已落盘", (out / "unified-manufacturing-package.json").is_file()
           and produced["schemaVersion"] == pkg["schemaVersion"])

    # 降级路径：只有 native 也能产出
    minimal = build_package(native)
    record("仅 native 输入可降级", len(minimal["geometryFeatures"]) == 0
           and minimal["pmiAnnotations"] == []
           and minimal["parseEngines"][0]["id"] == "CATIA_COM")

    failed = [name for name, ok, _ in results if not ok]
    print(f"\n结果：{len(results) - len(failed)}/{len(results)} 通过")
    if failed:
        print("失败项:", " / ".join(failed))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
