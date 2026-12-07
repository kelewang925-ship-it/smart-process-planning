"""SystemService.Evaluate 形态探针（开发期工具，不进主流程）。

目的：确定 CATIA V5 的 VBScript 内存宏到底接受哪种脚本形态。
失败的形态会抛出 com_error，这里逐个试、逐个记录，找出能用的最小写法。

用法：
    ../../.venv-cad/Scripts/python.exe -m tools.eval_probe
"""

from __future__ import annotations

import logging
import sys

from pycatia import CatScriptLanguage
from pycatia.in_interfaces.application import Application

from app.core.com_manager import co_uninitialize, connect

logging.getLogger("pycatia").setLevel(logging.WARNING)

LANG = CatScriptLanguage.CATVBScriptLanguage

VARIANTS: list[tuple[str, str, str, list[object]]] = [
    (
        "A/无参无类型",
        "Function ProbeA()\n  ProbeA = \"ok\"\nEnd Function\n",
        "ProbeA",
        [],
    ),
    (
        "B/有参有类型",
        "Public Function ProbeB(a, b)\n  ProbeB = CStr(a) & \"-\" & CStr(b)\nEnd Function\n",
        "ProbeB",
        [1, 2],
    ),
    (
        "C/返回As String",
        "Public Function ProbeC(a) As String\n  ProbeC = \"ok:\" & CStr(a)\nEnd Function\n",
        "ProbeC",
        ["x"],
    ),
    (
        "D/参数As Object",
        "Public Function ProbeD(o) As String\n  ProbeD = TypeName(o)\nEnd Function\n",
        "ProbeD",
        [None],
    ),
    (
        "E/两个函数(主+辅助)",
        "Public Function ProbeE(a)\n  ProbeE = Helper5(a)\nEnd Function\n"
        "Public Function Helper5(a)\n  Helper5 = \"h\" & CStr(a)\nEnd Function\n",
        "ProbeE",
        [7],
    ),
    (
        "F/带缩进如pycatia示例",
        "        \n        Public Function ProbeF(a)\n            ProbeF = \"indent-\" & CStr(a)\n        End Function\n        ",
        "ProbeF",
        [9],
    ),
    (
        "G/On Error Resume Next",
        "Public Function ProbeG(a)\n  On Error Resume Next\n  ProbeG = \"g\" & CStr(a)\nEnd Function\n",
        "ProbeG",
        [11],
    ),
]


def _try(application: Application, label: str, code: str, name: str, args: list[object]) -> None:
    try:
        value = application.system_service.evaluate(code, LANG, name, args)
        print(f"[OK]   {label}: {value!r}")
    except Exception as error:  # noqa: BLE001 - 就是要看各类失败
        text = str(error)
        short = text.replace("\n", " ")[:160]
        print(f"[FAIL] {label}: {type(error).__name__}: {short}")


def main() -> int:
    session = connect(launch=False)
    print(f"release={session.release}  documents={session.application.documents.count}")
    print("-" * 70)
    for label, code, name, args in VARIANTS:
        if any(arg is None for arg in args):
            continue  # 需要真实对象的变体单独处理
        _try(session.application, label, code, name, args)
    print("-" * 70)

    document = session.application.active_document
    part = getattr(document, "part", None)
    if part is not None:
        body = part.main_body
        _try(
            session.application,
            "H/传COM对象",
            "Public Function ProbeH(o) As String\n  ProbeH = TypeName(o)\nEnd Function\n",
            "ProbeH",
            [body.com_object],
        )
    else:
        print("[SKIP] H/传COM对象：当前文档不是 CATPart")
        print("[SKIP] I/FTA取面：无 Part")

    co_uninitialize()
    return 0


if __name__ == "__main__":
    sys.exit(main())
