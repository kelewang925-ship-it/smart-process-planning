"""catia-parser CLI。

用法：
    python -m app.main serve                              # 启动阶段二解析服务（HTTP）
    python -m app.main env
    python -m app.main probe --part "D:/.../A092-0003huosaigan.CATPart" --out backend/target/catia-probe
    python -m app.main probe --part ... --attach        # 用当前已打开的文档
    python -m app.main probe --part ... --launch        # 允许拉起 CATIA
    python -m app.main parse --part ... --out ... --attach
    python -m app.main semantics --native backend/target/catia-native/A092-0003/native-model.json \
        --match backend/target/catia-fusion/A092-0003/face-match-report.json \
        --out backend/target/catia-semantics/A092-0003
    python -m app.main fuse --native backend/target/catia-native/A092-0003/native-model.json \
        --semantic backend/target/catia-semantics/A092-0003/semantic-model.json \
        --faces backend/target/catia-fusion/A092-0003/faces.json \
        --match backend/target/catia-fusion/A092-0003/face-match-report.json \
        --occt <occt-result.json> --out backend/target/catia-fusion/A092-0003
    python -m app.main recognize --package backend/target/catia-fusion/A092-0003/unified-manufacturing-package.json \
        --out backend/target/catia-recognition/A092-0003
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .core.com_manager import CatiaUnavailable, co_uninitialize, connect
from .parser import run_parse
from .probe import run_probe


def _print(payload: dict) -> None:
    print(json.dumps(payload, ensure_ascii=False, indent=2))


def _cmd_env() -> int:
    try:
        session = connect(launch=False)
    except CatiaUnavailable as error:
        _print({"ok": False, "code": "CATIA_SESSION_UNAVAILABLE", "message": str(error)})
        return 2
    try:
        _print({
            "ok": True,
            "catiaRelease": session.release,
            "catiaFacts": session.facts,
            "documentsCount": session.application.documents.count,
            "activeDocument": str(getattr(session.application.active_document, "name", "")),
        })
        return 0
    finally:
        co_uninitialize()


def _cmd_probe(args: argparse.Namespace) -> int:
    part = Path(args.part).expanduser()
    if not args.attach and not part.is_file():
        _print({"ok": False, "code": "FILE_NOT_FOUND", "message": f"找不到 CATPart：{part}"})
        return 3
    try:
        report = run_probe(
            part,
            Path(args.out).expanduser(),
            launch=args.launch,
            attach=args.attach,
            keep_open=args.keep_open,
        )
    except CatiaUnavailable as error:
        _print({"ok": False, "code": "CATIA_SESSION_UNAVAILABLE", "message": str(error)})
        return 2
    except Exception as error:  # noqa: BLE001 - CLI 兜底，输出结构化错误
        _print({"ok": False, "code": "PROBE_FAILED", "message": f"{type(error).__name__}: {error}"})
        return 1
    finally:
        co_uninitialize()

    _print({
        "ok": True,
        "catiaRelease": report["environment"]["catiaRelease"],
        "counts": report["pmiSummary"],
        "conclusion": report["capabilities"]["conclusion"],
        "issues": len(report["issues"]),
        "outDir": str(Path(args.out).expanduser()),
    })
    return 0


def _cmd_parse(args: argparse.Namespace) -> int:
    part = Path(args.part).expanduser()
    if not args.attach and not part.is_file():
        _print({"ok": False, "code": "FILE_NOT_FOUND", "message": f"找不到 CATPart：{part}"})
        return 3
    try:
        model = run_parse(
            part,
            Path(args.out).expanduser(),
            launch=args.launch,
            attach=args.attach,
            keep_open=args.keep_open,
        )
    except CatiaUnavailable as error:
        _print({"ok": False, "code": "CATIA_SESSION_UNAVAILABLE", "message": str(error)})
        return 2
    except Exception as error:  # noqa: BLE001 - CLI 兜底，输出结构化错误
        _print({"ok": False, "code": "PARSE_FAILED", "message": f"{type(error).__name__}: {error}"})
        return 1
    finally:
        co_uninitialize()

    _print({
        "ok": True,
        "part": model["features"]["name"],
        "shapeCount": sum(len(body["shapes"]) for body in model["features"]["bodies"]),
        "parameterCount": model["features"]["parameterCount"],
        "pmi": model["pmi"]["counts"],
        "manufacturingSemantics": model["manufacturingSemantics"]["summary"],
        "issues": len(model["issues"]),
        "outFile": str(Path(args.out).expanduser() / "native-model.json"),
    })
    return 0


def _cmd_semantics(args: argparse.Namespace) -> int:
    """阶段四：统一 PMI 制造语义模型。

    已切换到 `semantics.builder`（S3.3 规则包）。旧的
    `extractors/manufacturing_semantics.py` 保留为兼容外壳但不再作为事实标准：
    它把非语义尺寸一律当 `LINEAR_DIMENSION` + `mm`、粗糙度一律当 `Ra`、
    无基准形位公差一律判 `MISSING_DATUM`（AUD-08）。
    """
    from .semantics.builder import build_semantics  # noqa: PLC0415

    native_path = Path(args.native).expanduser()
    if not native_path.is_file():
        _print({"ok": False, "code": "FILE_NOT_FOUND", "message": f"找不到 native-model：{native_path}"})
        return 3
    model = json.loads(native_path.read_text(encoding="utf-8"))
    pmi = model.get("pmi")
    if not pmi:
        _print({"ok": False, "code": "PMI_MISSING", "message": "native-model 中没有 pmi 字段"})
        return 3

    associations = None
    association_path = Path(args.associations).expanduser() if getattr(args, "associations", None) else None
    if association_path:
        if not association_path.is_file():
            _print({"ok": False, "code": "FILE_NOT_FOUND",
                    "message": f"找不到 PMI 关联结果：{association_path}"})
            return 3
        associations = json.loads(association_path.read_text(encoding="utf-8"))
    if getattr(args, "match", None):
        _print({"ok": True, "warning": "MATCH_REPORT_IGNORED",
                "message": "face-match-report.json 的门禁已被 geometry-mappings.json 取代，本次未使用"})

    standard = next((str(item.get("standard")) for item in pmi.get("annotationSets") or []
                     if (item or {}).get("standard")), "ISO 1101")
    payload = build_semantics(
        pmi,
        part_parameters=(model.get("designData") or {}).get("parameters"),
        standard=standard,
        source={
            "nativeModel": str(native_path),
            "associations": str(association_path) if association_path else None,
            "catiaRelease": model.get("environment", {}).get("catiaRelease"),
            "engine": "CATIA_COM",
        },
        associations=associations,
    )
    out_dir = Path(args.out).expanduser()
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / "semantic-model.json"
    out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    _print({
        "ok": True,
        "schemaVersion": payload["schemaVersion"],
        "summary": payload["summary"],
        "outFile": str(out),
    })
    return 0


def _cmd_fuse(args: argparse.Namespace) -> int:
    from .fusion.unified_package import run_fuse  # noqa: PLC0415

    native_path = Path(args.native).expanduser()
    if not native_path.is_file():
        _print({"ok": False, "code": "FILE_NOT_FOUND", "message": f"找不到 native-model：{native_path}"})
        return 3

    def optional(path: str | None) -> Path | None:
        return Path(path).expanduser() if path else None

    try:
        package = run_fuse(
            native_path,
            Path(args.out).expanduser(),
            semantic_path=optional(args.semantic),
            faces_path=optional(args.faces),
            match_path=optional(args.match),
            occt_result_path=optional(args.occt),
        )
    except (FileNotFoundError, ValueError, json.JSONDecodeError) as error:
        _print({"ok": False, "code": "FUSE_INPUT_INVALID", "message": f"{type(error).__name__}: {error}"})
        return 3

    _print({
        "ok": True,
        "schemaVersion": package["schemaVersion"],
        "summary": {
            "engines": [engine["id"] for engine in package["parseEngines"]],
            "nativeDesignFeatures": len(package["nativeDesignFeatures"]),
            "designParameters": len(package["designParameters"]),
            "geometryFeatures": len(package["geometryFeatures"]),
            "manufacturingFeatures": len(package["manufacturingFeatures"]),
            "pmiAnnotations": len(package["pmiAnnotations"]),
            "faceMapping": package["geometryMappings"]["summary"],
            "validation": package["validationResults"]["summary"],
        },
        "outFile": str(Path(args.out).expanduser() / "unified-manufacturing-package.json"),
    })
    return 0


def _cmd_recognize(args: argparse.Namespace) -> int:
    from .recognition.native_hints import build_native_hints, load_rules  # noqa: PLC0415

    package_path = Path(args.package).expanduser()
    if not package_path.is_file():
        _print({"ok": False, "code": "FILE_NOT_FOUND", "message": f"找不到统一数据包：{package_path}"})
        return 3
    try:
        package = json.loads(package_path.read_text(encoding="utf-8"))
        rules = load_rules(args.rules) if args.rules else load_rules()
        hints = build_native_hints(package, rules)
    except (OSError, ValueError, json.JSONDecodeError) as error:
        _print({"ok": False, "code": "RECOGNITION_INPUT_INVALID", "message": f"{type(error).__name__}: {error}"})
        return 3
    out_dir = Path(args.out).expanduser()
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / "native-design-hints.json"
    out.write_text(json.dumps(hints, ensure_ascii=False, indent=2), encoding="utf-8")
    (out_dir / "recognition-review-queue.json").write_text(
        json.dumps(hints["reviewQueue"], ensure_ascii=False, indent=2), encoding="utf-8")
    _print({
        "ok": True,
        "schemaVersion": hints["schemaVersion"],
        "summary": hints["summary"],
        "outFile": str(out),
        "engineInput": str(out.parent / "native-design-hints.json"),
    })
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="catia-parser", description="CATIA V5 原生解析服务")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("env", help="检测 CATIA 连接与版本")

    probe = sub.add_parser("probe", help="能力探测并导出报告")
    probe.add_argument("--part", required=True, help="CATPart 路径")
    probe.add_argument("--out", default="backend/target/catia-probe", help="报告输出目录")
    probe.add_argument("--attach", action="store_true", help="使用 CATIA 当前已打开的文档")
    probe.add_argument("--launch", action="store_true", help="没有运行中的 CATIA 时允许启动")
    probe.add_argument("--keep-open", action="store_true", help="解析后不关闭自己打开的文档")

    parse = sub.add_parser("parse", help="解析零件，输出 native-model.json")
    parse.add_argument("--part", required=True, help="CATPart 路径")
    parse.add_argument("--out", default="backend/target/catia-native", help="输出目录")
    parse.add_argument("--attach", action="store_true", help="使用 CATIA 当前已打开的文档")
    parse.add_argument("--launch", action="store_true", help="没有运行中的 CATIA 时允许启动")
    parse.add_argument("--keep-open", action="store_true", help="解析后不关闭自己打开的文档")

    match = sub.add_parser("match", help="面级配对：native-model + faces → 匹配报告")
    match.add_argument("--native", required=True, help="native-model.json")
    match.add_argument("--faces", required=True, help="faces.json（先跑 app.fusion.step_faces 生成）")
    match.add_argument("--out", default="backend/target/catia-fusion", help="报告输出目录")

    semantics = sub.add_parser("semantics", help="生成统一 PMI 制造语义模型")
    semantics.add_argument("--native", required=True, help="native-model.json")
    semantics.add_argument("--associations", help="pmi-associations.json（S3.4 PMI 几何关联结果）")
    semantics.add_argument("--match", help="已废弃：face-match-report.json，门禁改由 geometry-mappings.json 承担")
    semantics.add_argument("--out", default="backend/target/catia-semantics", help="输出目录")

    fuse = sub.add_parser("fuse", help="阶段五：生成统一零件制造数据包")
    fuse.add_argument("--native", required=True, help="native-model.json")
    fuse.add_argument("--semantic", help="semantic-model.json（阶段四，可选）")
    fuse.add_argument("--faces", help="faces.json（OCCT 面签名，可选）")
    fuse.add_argument("--match", help="face-match-report.json（面级配对，可选）")
    fuse.add_argument("--occt", help="OCCT result.json（几何/加工特征，可选）")
    fuse.add_argument("--out", default="backend/target/catia-fusion", help="输出目录")

    recognize = sub.add_parser("recognize", help="阶段六：生成可配置识别引擎的原生设计提示")
    recognize.add_argument("--package", required=True, help="unified-manufacturing-package.json")
    recognize.add_argument("--rules", help="自定义提示规则 JSON（缺省使用内置 config/native-feature-hints.json）")
    recognize.add_argument("--out", default="backend/target/catia-recognition", help="输出目录")

    serve = sub.add_parser("serve", help="启动解析服务（HTTP + 任务队列）")
    serve.add_argument("--host", default=None, help="监听地址，缺省 127.0.0.1")
    serve.add_argument("--port", type=int, default=None, help="监听端口，缺省 8710")
    serve.add_argument("--launch", action="store_true", help="允许服务拉起 CATIA")
    serve.add_argument("--allow-restart", action="store_true", help="允许受控重启自建 CATIA 实例")
    serve.add_argument("--job-dir", default=None, help="任务目录")

    args = parser.parse_args(argv)
    if args.command == "env":
        return _cmd_env()
    if args.command == "parse":
        return _cmd_parse(args)
    if args.command == "semantics":
        return _cmd_semantics(args)
    if args.command == "fuse":
        return _cmd_fuse(args)
    if args.command == "recognize":
        return _cmd_recognize(args)
    if args.command == "serve":
        from .api.app import run  # noqa: PLC0415 - 只有 serve 需要 fastapi
        from .config import ServiceConfig

        config = ServiceConfig.from_env()
        if args.host:
            config.host = args.host
        if args.port:
            config.port = args.port
        if args.launch:
            config.launch = True
        if args.allow_restart:
            config.allow_restart = True
        if args.job_dir:
            config.job_dir = Path(args.job_dir).expanduser()
        run(config)
        return 0
    if args.command == "match":
        from .fusion.matcher import _fmt, run_match  # noqa: PLC0415 - OCP 只在配对时需要

        report = run_match(Path(args.native).expanduser(), Path(args.faces).expanduser(),
                           Path(args.out).expanduser())
        print(_fmt(report))
        return 0
    return _cmd_probe(args)


if __name__ == "__main__":
    sys.exit(main())
