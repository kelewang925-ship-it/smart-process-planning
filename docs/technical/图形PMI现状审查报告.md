# 图形 PMI 现状审查报告

复核日期为 2026-12-02。依据《图形 PMI 语义化识别技术设计 V1.0》、现有 CAD/OCCT、CATIA、CATIA/STEP PMI 设计及加工特征覆盖说明。工作区、Git 跟踪文件及项目上级目录中未找到 `AGENTS.md`。

## GPMI-01 实际调用链与结论

| 入口 | 实际调用链 | 边界 |
| --- | --- | --- |
| STEP/STP 单文件 | `frontend/vite.config.js` 注册本地作业 → `frontend/src/api/cad/localCadAnalysis.js` → `backend/cad-analysis/analyze.py` → `step_pmi.read_step` → XDE 与旧格式图形适配器 → `result.json`、`model.glb` | 作业先尝试同一次 OCCT 导入中的 PMI 和 B-Rep。PMI 失败可退回几何加载。 |
| CATPart 单文件 | 外部 `CAD_CATPART_CONVERTER`（配置时）或 `analyze.convert` 通过 PyCATIA 调用 CATIA V5 导出 → 同一 STEP 流程 | 当前分析器无独立 CATPart FTA 语义读取。A092 原始 CATPart 本次运行返回 `CATIA_SESSION_UNAVAILABLE`，同源重导出与信息保留率未验收。CATPart SHA-256 `b6a6e1c63c6cd9549b47f68015a4633d9a5221f8e496273a29f58322ae741b44`。 |
| CATIA 识别文件夹 | `recognitionFolderFiles.js`、`recognitionFolder.js` 读取独立 `pmi.json`、模型及映射数据 | 外置 JSON 可带制造值。它与原始 CATPart、编号 STEP、派生展示 STEP 都是不同载体。 |
| 加工特征与查看器 | `analyze.py` 读作业的 `feature-definitions.json`，用真实几何面生成特征，`step_pmi.link_features` 关联候选。GLB 网格和 `geometry` 共用 `S001-F…`，`AnalysisViewer.jsx` 在相同 `cad_mm` 坐标上显示 `presentation.polylines`。 | 标注按 `PMI:#实体号` 可回溯，面 ID 可定位。折线索引无 CAD 面 ID 语义。现有特征编辑可录入公差和粗糙度，逐 PMI 审核、确认及留痕仍待开发。 |

### 业务样件复现

使用 `零件解析文件/A092-0003.catia-recognition/A092-0003huosaigan.stp`，AP203 Ed2，SHA-256 `eda50422911ac363481b4a37c3b9555e678e9427455157049c0bc8ffa94c2070`。运行项目 venv 的 Python 3.12，CadQuery 2.8.0、OCP 7.9.3.1、PyCATIA 0.10.1。读取器启用 GD&T，统一为毫米，源文件可独立导入。以 `input.step` 调用 `analyze(directory, 'STEP')`，使用空作业配置复现，未装入业务特征库快照。

真实运行依次输出 `IMPORTING`、`RECOGNIZING`、`MESHING`、`VALIDATING`，输出 213 个面、117 条基础几何特征、95,545 个网格三角形及 1,939,956 字节 GLB。`result.json` 为 `graphic_only`，38 条标注有可显示折线，83 条源几何引用可定位。源文件盘点也得到 38 条复合 `ANNOTATION_OCCURRENCE`、38 个 `GEOMETRIC_CURVE_SET`、633 个 `POLYLINE`、83 个 `DRAUGHTING_MODEL_ITEM_ASSOCIATION`。文件无 `TEXT_LITERAL`、`ANNOTATION_TEXT_OCCURRENCE`、语义尺寸/偏差、形位公差或粗糙度实体。

| 样例 | 实际源链与中间 JSON | 实际缺失 |
| --- | --- | --- |
| 尺寸 `PMI:#11447` | `#11447 → #11442`，名称 `尺寸.3`，类别 `general dimension`。15 条折线，首点 `[36.6756210327, 1217.40991211, 6.63558483124]`。`#564`、`#1046` 定位 `S001-F000020`、`S001-F000040`。 | 无尺寸全文、数值或偏差。 |
| 形位公差 `PMI:#33997` | `#33997 → #33994`，名称 `同心度.1`，类别 `concentricity`。20 条折线，首点 `[-76.9000015259, 1368.43041992, 0]`。`#1408`、`#1396` 定位 `S001-F000057`、`S001-F000056`。 | 无量值或结构化公差框、基准序列。 |
| 粗糙度 `PMI:#14365` | `#14365 → #14362`，名称 `粗糙度.2`，类别 `surface roughness`。8 条折线，首点 `[50.3527374268, 1271.78637695, 7.11418819427]`。`#1222`、`#970` 定位 `S001-F000048`、`S001-F000037`。 | 无 Ra/Rz、值、单位或材料去除要求。 |

三个实例均是曲线笔画，源文件无网格化标注。`#11441 → #47470 → #47469 → #47468` 提供绘图模型和正视图标注平面。三条折线各自共面，尺寸与粗糙度的 Z 与源平面 Z=0 有偏移。源代码能沿平面找到绘图模型，但现有 JSON 未传平面、视图、原始字符串编码或逐条折线实体号。无证据可将这三条标注的某些折线直接标为引线，文件无 `CAMERA_MODEL`。A092 审查中导出了三条真实中间数据到本地 `%TEMP%/gpmi-audit-a092.json`。

**业务根因已复现。** A092 编号 STEP 以类别标签标识标注，制造值和工程符号仅保留在笔画中。旧格式适配器能恢复折线和源几何引用，查看器直接绘线。没有可由 XDE、JSON 或浏览器恢复的原生制造数值。文件中保有类别证据和标注平面，后续可以复用。这个结论适用于已审查的导出件，CATPart 原生数据与其他导出配置需独立比较。

### 语义正对照

| 真实文件 | XDE 尺寸 / 形位 / 基准 / 图形行 | 源实体和序列化证据 |
| --- | --- | --- |
| `nist_ftc_06_asme1_ap242-e2.stp` | 24 / 27 / 59 / 23 | 14 个 `DIMENSIONAL_SIZE`、10 个 `DIMENSIONAL_LOCATION`、19 个 `PLUS_MINUS_TOLERANCE`、67 个网格标注。`Position.1` 有 `0.508 mm` 输出。SHA-256 `b87afb7f25adc0d44d12e182209d50f0b085b533c0742fb8ffd58f4c87403447`。 |
| `nist_stc_06_asme1_ap242-e3.stp` | 17 / 25 / 51 / 2 | 14 个 `DIMENSIONAL_SIZE`、3 个 `DIMENSIONAL_LOCATION`、16 个 `PLUS_MINUS_TOLERANCE`、42 个网格标注。`Feature Control Frame (23)` 有 `0.254 mm` 输出。SHA-256 `71777c28da76da0e8a667e4cbe792d5f72c09b5c56440c9744d3d50ca96ecc8d`。 |

计数口径分别是 XDE 标签行和 Part 21 实体。`GetRefShapeLabel_s`、标注对象 `GetPlane` 当前 Python 绑定存在，`STEPCAFControl_Reader.GetGDTPresentations` 当前 Python 类未暴露。具备 XDE 表现的行目前输出 `not_exported`，和 A092 已有折线的路径不同。原生形位公差可沿既有唯一名称、类型、量值与单位校验规则回读。配合等级目前只输出存在标记。未生成 A092 的独立 SFA 报告。公开说明中 SFA 分别报告语义和图形 PMI，本文计数来自项目读取器及源文件探针。[NIST SFA 用户指南](https://www.nist.gov/publications/step-file-analyzer-and-viewer-user-guide-update-7)

## GPMI-02 变更与验收

- `step_pmi_audit.py` 新增本地探针，复用既有 Part 21 分句、词法及实体成分解析。可选导出源实体 ID、带引号的原始字符串、解码文本和引用路径。文本证据仅取 `TEXT_LITERAL` 的字面量字段，保留无归属文本供排查。`X`、`X2`、`X4` 和双撇号有明确解码，未支持的编码保留原文。`step_tolerance_values.py` 允许按编号补读上下文实体。
- 本批三个真实 STEP 均未检出标注文字；两个 NIST 文件验证原生语义仍有数值。引用成环、跨行语法和 Unicode 的文字正例由独立语法测试验证。该测试属于合成边界用例，真实带 `TEXT_LITERAL` 样件的完整验收待补。
- 补查六个编号 AP203 Ed2 STEP，按 A066、A092、A095、A119、D002、E008 顺序得到 25、38、27、51、22、63 个 `ANNOTATION_OCCURRENCE`，均未检出标注文字。六个 AP242 派生展示文件均未检出这些图形标注实例或语义 PMI 实体。该差异说明归档文件的用途不同。CATIA 原生导出参数仍待核对。
- 识别包摘要另有一个已复现的显示缺口。A092 的 `pmi.json` 记录 `PMI025` 为 `concentricity`，值 `0.05mm`，旧逻辑只接受 `annotation`。`stepPmiSummary.js` 复用类别表和原有唯一名称及精确面引用检查，允许类别一致的形位公差读取。基于该真实识别包的 Vitest 用例先复现 `null`，修改后返回 `0.05mm`。单独上传该 STEP 时仍以源文件证据为准。
- 探针记录文字证据，生产端原生语义保留现有 XDE 路径。对 A092 可独立推进源分组、投影和人工检查；厂内标准配置与图上真值仍需核定。

```powershell
& .venv-cad/Scripts/python.exe -B backend/cad-analysis/step_pmi_audit.py '零件解析文件/A092-0003.catia-recognition/A092-0003huosaigan.stp' --entity '#11447' --entity '#14365' --entity '#33997' --entity '#47470'
& .venv-cad/Scripts/python.exe -B -m unittest discover -s backend/cad-analysis -p test_step_pmi_audit.py
& .venv-cad/Scripts/python.exe -B -m unittest discover -s backend/cad-analysis -p test_step_pmi.py
```

阶段判定为 GPMI-01 核心根因复现通过，CATIA 原生和 SFA 独立对照待补；GPMI-02 源文件盘点和回归探针可用，真实源文本正例待补。
