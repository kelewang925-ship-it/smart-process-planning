"""FTA 取面脚本形态探针（开发期工具）。

上一个探针证明 SystemService.Evaluate 可用，所以「未知宏函数」来自脚本本身
无法编译/注册。这里拿真实 Annotation 逐个变体试，定位到底是哪一行。

用法：
    ../../.venv-cad/Scripts/python.exe -m tools.surface_probe
"""

from __future__ import annotations

import logging
import sys

from pycatia import CatScriptLanguage
from pycatia.in_interfaces.application import Application

from app.core.com_manager import co_uninitialize, connect

logging.getLogger("pycatia").setLevel(logging.WARNING)

LANG = CatScriptLanguage.CATVBScriptLanguage

# 只有一句：数一数有几张面。用来判断 GetSurfacesCount 能否调用。
COUNT_ONLY = """
Public Function SurfaceCount(oAnnot)
  SurfaceCount = -1
  On Error Resume Next
  SurfaceCount = oAnnot.GetSurfacesCount
End Function
"""

# 原 vba.py 形态：带 As Object / As String 类型声明
TYPED = """
Public Function SurfaceLabels(oAnnot As Object) As String
    Dim n As Long
    Dim arr() As Variant
    Dim i As Long
    Dim out As String
    On Error Resume Next
    n = oAnnot.GetSurfacesCount
    If Err.Number <> 0 Then
        SurfaceLabels = "ERR" & Chr(9) & "GetSurfacesCount" & Chr(9) & Err.Description
        Exit Function
    End If
    If n <= 0 Then
        SurfaceLabels = ""
        Exit Function
    End If
    ReDim arr(n - 1)
    oAnnot.GetSurfaces arr
    If Err.Number <> 0 Then
        SurfaceLabels = "ERR" & Chr(9) & "GetSurfaces" & Chr(9) & Err.Description
        Exit Function
    End If
    out = ""
    For i = 0 To n - 1
        If out <> "" Then out = out & Chr(10)
        out = out & DescribeRef(arr(i))
    Next i
    SurfaceLabels = out
End Function

Public Function DescribeRef(o As Object) As String
    Dim t As String
    Dim nm As String
    Dim dn As String
    t = "": nm = "": dn = ""
    On Error Resume Next
    t = TypeName(o)
    nm = o.Name
    dn = o.DisplayName
    On Error GoTo 0
    DescribeRef = t & Chr(9) & nm & Chr(9) & dn
End Function
"""

# 去掉参数/返回类型声明，其余同 TYPED
UNTYPED = TYPED.replace("(oAnnot As Object) As String", "(oAnnot)")
UNTYPED = UNTYPED.replace("(o As Object) As String", "(o)")
UNTYPED = UNTYPED.replace("Dim n As Long", "Dim n")
UNTYPED = UNTYPED.replace("Dim i As Long", "Dim i")
UNTYPED = UNTYPED.replace("Dim out As String", "Dim out")
UNTYPED = UNTYPED.replace("Dim t As String", "Dim t")
UNTYPED = UNTYPED.replace("Dim nm As String", "Dim nm")
UNTYPED = UNTYPED.replace("Dim dn As String", "Dim dn")

# 单函数版：不调用辅助函数，直接拼字符串
SINGLE = """
Public Function SurfaceLabels(oAnnot)
    Dim n, arr, i, out, o
    out = ""
    On Error Resume Next
    n = oAnnot.GetSurfacesCount
    If Err.Number <> 0 Then
        SurfaceLabels = "ERR" & Chr(9) & "GetSurfacesCount" & Chr(9) & Err.Description
        Exit Function
    End If
    If n <= 0 Then
        SurfaceLabels = ""
        Exit Function
    End If
    ReDim arr(n - 1)
    oAnnot.GetSurfaces arr
    If Err.Number <> 0 Then
        SurfaceLabels = "ERR" & Chr(9) & "GetSurfaces" & Chr(9) & Err.Description
        Exit Function
    End If
    For i = 0 To n - 1
        If out <> "" Then out = out & Chr(10)
        out = out & TypeName(arr(i))
    Next i
    SurfaceLabels = out
End Function
"""


def _call(application: Application, label: str, code: str, name: str, args: list[object]) -> None:
    try:
        value = application.system_service.evaluate(code, LANG, name, args)
        text = repr(value)
        print(f"[OK]   {label}: {text[:200]}")
    except Exception as error:  # noqa: BLE001
        short = str(error).replace("\n", " ")[:150]
        print(f"[FAIL] {label}: {short}")


def main() -> int:
    session = connect(launch=False)
    document = session.application.active_document
    part = getattr(document, "part", None)
    if part is None:
        print("当前文档不是 CATPart")
        co_uninitialize()
        return 2

    annotations = part.annotation_sets.item(1).annotations
    annotation = annotations.item(1)
    raw = annotation.com_object
    print(f"release={session.release}  标注数={annotations.count}  样本={annotation.name}({annotation.type})")
    print("-" * 78)

    _call(session.application, "1/只数面(无类型)", COUNT_ONLY, "SurfaceCount", [raw])
    _call(session.application, "2/原形态(有类型)", TYPED, "SurfaceLabels", [raw])
    _call(session.application, "3/去类型声明", UNTYPED, "SurfaceLabels", [raw])
    _call(session.application, "4/单函数版", SINGLE, "SurfaceLabels", [raw])

    co_uninitialize()
    return 0


if __name__ == "__main__":
    sys.exit(main())
