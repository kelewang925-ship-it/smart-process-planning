"""VBA 桥：补齐 pycatia 没有实现的 FTA 接口。

pycatia 0.10.1 的 `Annotation.get_surfaces()` 是空壳（方法体只有一句
`return self.annotation.GetSurfaces(o_safe_array)`，注释里说明 Python 无法直接
构造 VARIANT 数组）。而"标注挂在哪个面"恰恰是本系统最需要的信息，所以这里
通过 `SystemService.Evaluate` 执行 VBA，在 CATIA 进程内取回 SAFEARRAY。

实测结论（R20，A092-0003，2026-12）——这几条是踩过的坑，改脚本前务必先读：

1. 数组必须声明成 `Dim arr() As Variant`。写成 `Dim arr` 再 `ReDim` 时
   `GetSurfaces arr` 不报错，但数组里全是 Empty，看起来"调用成功、数据为空"，
   非常容易误判成接口不可用。
2. `GetSurfaces` 回填的是字符串（TypeName 返回 String），形如
   `零件名/零件几何体/特征名/面`，不是 COM 对象，不能对元素调 `.Name`。
3. `For i = 0 To n - 1` 会让内存宏编译失败，报的还是"未知宏函数"这种误导性
   错误。必须先把上界算到变量：`m = n - 1` 再 `For i = 0 To m`。
4. 返回类型不要写 `As String`、参数不要写 `As Object`，一律留空最稳。

返回值不可靠时统一返回 (None, 错误描述)，由调用方记进 issues，不伪造数据。
"""

from __future__ import annotations

from typing import Any

from pycatia import CatScriptLanguage

FIELD_SEPARATOR = "\t"
RECORD_SEPARATOR = "\n"

_SURFACE_LABELS_SCRIPT = """
Public Function SurfaceLabels(oAnnot)
    Dim n
    Dim arr() As Variant
    Dim i
    Dim m
    Dim out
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
    m = n - 1
    For i = 0 To m
        If out <> "" Then out = out & Chr(10)
        out = out & DescribeRef(arr(i))
    Next
    SurfaceLabels = out
End Function

Public Function DescribeRef(o)
    Dim t
    t = TypeName(o)
    If t = "String" Then
        DescribeRef = "label" & Chr(9) & o
    Else
        Dim nm
        nm = ""
        On Error Resume Next
        nm = o.Name
        On Error GoTo 0
        DescribeRef = "object" & Chr(9) & nm & Chr(9) & t
    End If
End Function
"""


def _split_label(label: str) -> dict[str, str | None]:
    """把 `零件名/零件几何体/旋转体.1/面` 拆成结构。

    CATIA 的面路径层级并不固定（可能带多级 HybridBody），所以这里只取首段
    作为零件名、其余按 `body/feature/element` 从右往左截取。
    """
    parts = [item for item in label.split("/") if item]
    result: dict[str, str | None] = {
        "raw": label,
        "part": None,
        "body": None,
        "feature": None,
        "element": None,
    }
    if not parts:
        return result
    if len(parts) >= 4:
        result["part"] = parts[0]
        result["element"] = parts[-1]
        result["feature"] = parts[-2]
        result["body"] = "/".join(parts[1:-2])
    elif len(parts) == 3:
        result["part"], result["feature"], result["element"] = parts
    elif len(parts) == 2:
        result["feature"], result["element"] = parts
    else:
        result["element"] = parts[0]
    return result


def surface_labels(application: Any, annotation: Any) -> tuple[list[dict[str, Any]] | None, str | None]:
    """读取标注引用的几何对象。

    返回 (refs, issue)。refs 为 None 表示读取失败，[] 表示该标注没有几何引用。
    """
    try:
        raw = application.system_service.evaluate(
            _SURFACE_LABELS_SCRIPT,
            CatScriptLanguage.CATVBScriptLanguage,
            "SurfaceLabels",
            [annotation.com_object],
        )
    except Exception as error:  # noqa: BLE001 - 单条标注失败不应中断整次解析
        return None, f"{type(error).__name__}: {error}"

    if raw is None:
        return [], None

    text = str(raw)
    if text.startswith("ERR" + FIELD_SEPARATOR):
        parts = text.split(FIELD_SEPARATOR)
        detail = parts[2] if len(parts) > 2 else ""
        return None, f"VBA:{parts[1]}:{detail}"

    if not text.strip():
        return [], None

    refs: list[dict[str, Any]] = []
    for record in text.split(RECORD_SEPARATOR):
        if not record.strip():
            continue
        fields = record.split(FIELD_SEPARATOR)
        fields += [""] * (3 - len(fields))
        kind = fields[0]
        if kind == "label":
            ref = _split_label(fields[1])
            ref["kind"] = "label"
        else:
            ref = {
                "kind": "object",
                "name": fields[1],
                "objectType": fields[2],
            }
        refs.append(ref)
    return refs, None


_LIMITS_SCRIPT = """
Public Function DimensionLimits(oAnnot)
    Dim dl
    Dim b
    Dim u
    On Error Resume Next
    Set dl = oAnnot.DimensionLimit
    If Err.Number <> 0 Then
        DimensionLimits = "ERR" & Chr(9) & "DimensionLimit" & Chr(9) & Err.Description
        Exit Function
    End If
    dl.Limits b, u
    If Err.Number <> 0 Then
        DimensionLimits = "ERR" & Chr(9) & "Limits" & Chr(9) & Err.Description
        Exit Function
    End If
    DimensionLimits = CStr(b) & Chr(9) & CStr(u)
End Function
"""


def dimension_limits(application: Any, annotation: Any) -> tuple[dict[str, float] | None, str | None]:
    """读取尺寸上下偏差（毫米）。

    `DimensionLimit.Limits` 是 out 参数形式，pycatia 的 `limits(o_bottom, o_up)`
    只是把两个 float 传进去，Python 拿不回结果，所以同样走 VBA 桥。
    """
    try:
        raw = application.system_service.evaluate(
            _LIMITS_SCRIPT,
            CatScriptLanguage.CATVBScriptLanguage,
            "DimensionLimits",
            [annotation.com_object],
        )
    except Exception as error:  # noqa: BLE001
        return None, f"{type(error).__name__}: {error}"

    text = str(raw or "")
    if text.startswith("ERR" + FIELD_SEPARATOR):
        parts = text.split(FIELD_SEPARATOR)
        detail = parts[2] if len(parts) > 2 else ""
        return None, f"VBA:{parts[1]}:{detail}"
    if not text.strip():
        return None, "EMPTY"

    fields = text.split(FIELD_SEPARATOR)
    try:
        return {"lower": float(fields[0]), "upper": float(fields[1])}, None
    except (IndexError, ValueError):
        return None, f"UNPARSED:{text[:60]}"
