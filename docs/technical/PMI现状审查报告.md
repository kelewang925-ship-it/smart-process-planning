# CATPart 与 STEP PMI 现状审查及首轮验证

## 接入前的调用链

- 独立三维模型解析通过 Vite 的 `/api/v1/cad-analysis/jobs` 启动 `backend/cad-analysis/analyze.py`。STEP 由 CadQuery 调用 `STEPControl_Reader` 读取，旧版 `result.json` 只有几何、特征和网格数据。数据库和页面都没有收到源 STEP 的 PMI。作业产物由本地服务按账号保存在 `backend/target/cad-analysis/`。
- CATPart 先由已有的 PyCATIA 0.10.1 / CATIA V5 会话导出 STEP。若配置了 `CAD_CATPART_CONVERTER`，则由该程序先生成 STEP。两种分支均将 STEP 交给同一个 Python 解析器。本机用 A066Z-107 原文件运行，转换步骤返回 `CATIA_SESSION_UNAVAILABLE`，未能验证该分支在实际授权环境中的 PMI 保留率。
- CATIA 识别文件夹继续从包中的 `pmi.json` 读取导出数据。实测 `零件解析文件` 下的 6 个 `viewable.derived.stp` 均声明了 AP242，XDE 中尺寸、形位公差、基准标签均为 0，读取到的 STEP 实体中未见常见的语义或图形 PMI。对应的辅助文件合计包含 236 条标注。导出参数仍待核对。
- 工作台的 CAD 预览使用自己的 `occt-import-js` 几何链路。本次 PMI 能力的入口为「工艺编制 → 三维模型解析」。

## 首轮 STEP 接入

Python 3.12、CadQuery 2.8.0、OCP 7.9.3.1。使用 `STEPCAFControl_Reader` 启用 GD&T，在同一次导入中获取几何与 XDE 标注。几何沿用单闭合实体校验和逐面 GLB。`result.json` 的 `pmi` 字段保存 STEP schema、SHA-256、读取状态、源实体统计和标注。CATPart 转换成功时，转换产物走同一套逻辑并记录产物哈希。

标注保留 XDE 标签、两组源引用和类型。与同次导入的真实面一致时，页面可以定位该面。边、点、未匹配及歧义引用保留在明细中。根据引用面得出的加工特征关联记录为候选。没有读取证据时，文件级状态为 `unknown`。

公差验证中发现，当前 OCP 对部分原文件中的复合长度量值没有绑定 `Magnitude()`，XDE 返回默认 0。对这类条目，只在源文件和 XDE 中的名称分别唯一、形位类型一致、量值引用完整且单位可确认时回读 STEP 原值。否则保留空值及诊断。NIST CTC-01 的平面度 `#57 → #82` 为 `0.2 mm`，垂直度 `#56 → #83` 为 `1.5 mm`。尺寸回归覆盖 `60°`、单侧上偏差 `0` 与下偏差 `−0.2 mm`，以及极限尺寸 `34.8–35.2 mm`。

## 业务主样件 A092-0003

业务验证以 `零件解析文件/A092-0003.catia-recognition/A092-0003huosaigan.stp` 为主。此文件由 CATIA V5R20 导出，声明 AP203 Edition 2。SHA-256 为 `eda50422911ac363481b4a37c3b9555e678e9427455157049c0bc8ffa94c2070`。它与同目录的 `viewable.derived.stp` 是两份不同的文件。

原文件有 38 个复合 `ANNOTATION_OCCURRENCE`。OCP 7.9.3.1 将这些复合实体保留为 `StepData_UndefinedEntity`，XDE 标注列表为空。解析器沿 `STYLED_ITEM → GEOMETRIC_CURVE_SET → POLYLINE` 读取 38 条图形标注，共 633 条原始折线。83 条源 STEP 几何引用均可通过同一次 OCCT 导入的形状绑定到模型面。该样件输出 213 个几何面。原文件的尺寸和粗糙度以笔画表示，读取得到的图形不写入结构化制造数值。

「STEP PMI」的「查看原始图形」在三维查看器中显示所选标注。「全部 PMI」控制整层图形，「跟随选择显示 PMI」按选中的几何面或加工特征实际绑定的面显示对应标注。模型详情显示全件的尺寸、基准、公差和粗糙度。选择特征时，详情只显示该选择引用的制造要求和人工录入值。

## 六份编号 STEP 样件

本轮测试使用各识别包下以零件编号命名的新 STEP。图形数包括有源记录但图形未完整恢复的标注。边引用按真实拓扑相邻面用于选择联动。

| 样件 | PMI 条目 | 可显示原图 | 精确源引用 |
| --- | ---: | ---: | ---: |
| A066Z-107 | 25 | 23 | 74 |
| A092-0003 | 38 | 38 | 83 |
| A095-0007 | 27 | 26 | 52 |
| A119Z-0009 | 51 | 49 | 281 |
| D002_1-3001B | 22 | 22 | 47 |
| E008-4211-121 | 63 | 62 | 217 |

## NIST 样本验证

样本来自用户放入工作区的 `NIST-PMI-STEP-Files/NIST-PMI-STEP-Files/`。测试数据包的 `README.txt` 区分了 AP242 语义和图形版本、AP203 图形版本及仅几何版本。下表计数为 XDE 读取结果，基准按 XDE 标签计数。原始实体和标签数量与独立工具的标注实例统计口径可能不同。

| 样本 | 尺寸 | 形位公差 | 基准 | 仅图形 | 面数 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `nist_ctc_01_asme1_ap242-e1.stp` | 12 | 6 | 11 | 9 | 117 |
| `AP203 with PMI/nist_ctc_01_asme1_ap203.stp` | 0 | 0 | 0 | 21 | 139 |
| `AP203 geometry only/nist_ctc_01_asme1_rd.stp` | 0 | 0 | 0 | 0 | 139 |

- AP242 正例 SHA-256 `85a5752da05f53c456ca3a9e038c90358e1d5a3141d1f0d6e5f0970f2356e821`
- AP203 图形正例 SHA-256 `a3058f47323c7e0e24249eeaa19939867e66b243058805f67cd1b93c41f6c806`
- AP203 几何对照 SHA-256 `e081d518484d5c708c6729353237f94a7d97da2b74a10d60d4c0d146d67a5855`

复现命令

```powershell
& .venv-cad/Scripts/python.exe -B -m unittest discover -s backend/cad-analysis -p test_step_pmi.py
```

通过「三维模型解析」上传 AP242 正例，再打开「STEP PMI」查看、筛选标注及定位已关联的几何面。构建产物的浏览器联调已用该样件验证上传、38 条标注、真实 GLB 加载和面定位。旧作业需要重新解析以生成新字段。

## 待验证能力

独立 SFA 对照、CATIA V5 原生和同源重导出验证、捕获视图、PMI 人工补充与确认、复合公差框和配合等级完整保留仍待后续验证或接入。尺寸偏差按当前 OCP 提供的公差字段归一，特殊符号组合的原始偏差与单位仍需逐项验证。当前几何入口仍要求单个闭合实体，部分 NIST 样件会触发既有的模型限制。已读 PMI 用于检查和定位，尚未接入工艺推理。
