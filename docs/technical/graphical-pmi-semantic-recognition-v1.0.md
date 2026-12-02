# 图形 PMI 语义化识别技术设计 V1.0

| 项目 | 内容 |
|---|---|
| 适用系统 | 智能工艺系统 / 文件解析与特征分析节点 |
| 版本 | V1.0 · 2026-12-02 |
| 建设目标 | 将已能显示的图形 PMI 转为可审核、可关联、可用于工艺推理的制造信息 |
| 当前状态 | 用户反馈 CATPart、STEP/STP 均已支持上传和几何解析，PMI 图形已能在三维查看器中显示；公差、粗糙度等具体值尚无法有效提取 |
| 已知约束 | 厂内 CATIA 可选协议为 203 iso、203+ext、214 iso、203 ed2；不能依赖 AP242 导出或强制升级 CATIA；内网部署优先 |
| 技术基线 | 现有 CATPart 解析器、STEP + OCCT、Three.js、React + JS + Ant Design + Vite、Java + MySQL、现有可编辑 JSON 加工特征库 |
| 建议新增技术 | SVG/PNG 投影、OpenCV、PaddleOCR 本地推理、工程符号模板、JSON 识别规则、可选 AI 视觉辅助 |
| 配套文档 | 《CATIA 与 STEP 三维 PMI 标注解析技术设计 V1.0》《轴类零件加工特征分类与识别规则规范 V1.0》《CAD 文件解析、加工特征识别与三维模型展示技术设计方案 V1.0》 |

本文是前述 PMI 技术设计的增量专项规范，不替代原有文件上传、几何解析、语义 PMI、三维渲染和特征库功能。现状来自用户反馈，尚未审查实际源码及带标注源文件，不得将“纯图形数据”认定为已经验证的唯一根因。下文中的数据、API、路径和指标是建议，实施前须适配真实项目。

## 1. 问题定义与建设原则

图形 PMI 描述标注如何绘制（线段、曲线、轮廓、网格、文字等）；语义 PMI 描述标注的制造含义、数值、单位、修饰符和引用对象。已有图形可视化不代表可直接读取公差等字段。部分图形 PMI 可能还保留文字、原始属性或语义引用，必须先审计原始文件及解析器输出，不应立即将所有标注送入 OCR。

本模块的任务是从可见证据恢复制造语义的**候选结果**，而不是把图形推断伪装为 CAD 原生语义 PMI。纯图形中的隐含标准、被截断文字、缺失引线或不可区分符号可能无法可靠恢复；不得承诺百分之百可恢复。

- 原生语义优先，其次原始文本，再其次矢量识别和 OCR；视觉大模型仅辅助复杂场景。
- 复用已实现的 PMI 图形资产、标注 ID、三维显示和几何面映射；不得重新实现一套查看器。
- 原始图形、原始文本、OCR 输出、结构化候选、用户确认值分别保存，不相互覆盖。
- 关键尺寸、公差、粗糙度、基准及制造要求的图形推断必须审核后才可作为确定工艺输入。OCR 高分不等于正确，也不等于已确认。
- 几何尺寸仅用于交叉校验，不能反推出制造公差、粗糙度、硬度或材料。
- 不强制安装 CATIA，不默认引入付费 SDK，不上传厂内模型、标注图片或技术要求到外部服务。

## 2. 总体架构与技术路线

```text
CATPart / STEP / STP
         │
现有 CAD 适配器 + OCCT/XDE（保留）
         │
原生 PMI 语义 ────────────────┐
图形 PMI + 原始引用 + 视图      │
         │                    │
  原始 STEP/SDK 文本审计       │
         │                    │
  标注分组、局部二维投影       │
         │                    │
  SVG / PNG + 可逆坐标映射     │
         │                    │
  矢量符号 / OCR / 可选视觉AI  │
         │                    │
  结构化规则解析与候选结果 ────┤
                              │
     统一 PMI 实例 + 证据与冲突处理
                              │
     几何引用 → 加工特征关联及校验
                              │
     Three.js 现有标注层 + 审核面板
                              │
     已确认制造信息 → 工艺路线生成
```

| 模块 | 职责 | 选型及约束 |
|---|---|---|
| Source Audit | 读取源 PMI、实体引用、文本和协议 | 现有 CAD 解析器、OCCT；按实际版本核实 |
| Presentation Adapter | 复用图形表现，统一坐标与标注分组 | 现有数据结构优先 |
| Projection | 标注平面计算、矢量及栅格化 | OCCT 或复用精确坐标；SVG/PNG |
| Recognition | 字符、符号、公差框及版面识别 | OpenCV + PaddleOCR + 矢量模板 |
| Semantic Parser | 文本语法、单位、公差字段、技术要求 | 确定性规则 + JSON，复杂文本可用 AI 候选 |
| Validation & Mapping | 证据核对、几何关联、冲突处理 | OCCT 精确几何、现有 AFR 结果 |
| Review | 审核、修正、人工关联、留痕 | React + Ant Design + Three.js |
| Persistence & Workflow | 任务、结果、版本、权限、工艺输入 | 现有 Java/MySQL 与文件存储 |

优先在现有 CAD 服务中实现投影及适配；OCR 如需 Python 依赖，则可独立进程或本地服务，通过受控接口调用。不要在未检查现有目录、语言和部署方式前强制新建微服务。依赖版本、CPU/GPU、模型权重、授权需通过实际测试确定。

## 3. AI 首先执行的现状审查（GPMI-01）

1. 阅读 AGENTS.md、现有设计文档、解析器及查看器实现，定位 CATPart 与 STEP 两条真实调用链。
2. 使用一个真实有图形标注的 AP203 ed2 文件复现；记录源文件哈希、协议、库版本、解析配置、PMI 数量、显示资产及引用信息。若无法获得真实样本，使用 NIST 公开样本验证能力，并将厂内文件复现列为未完成。
3. 导出一条已显示的尺寸、一条形位公差、一条粗糙度的中间数据（脱敏或仅在内网保存），逐项检查是否有字符串、字符编码、曲线、网格、标注平面、引线、捕获视图、引用对象。
4. 对照 NIST STEP File Analyzer and Viewer 的 semantic/graphic PMI 报告，确认源文件是否含语义标注、图形标注或文本；检查转换前后差异与现有 JSON 序列化是否丢字段。
5. 查找已实现的 XDE/原始 STEP 实体解析代码；若可直接读取所需数据，应先修复读取链，不必运行 OCR。
6. 审查现有加工特征实例、JSON 定义库、原始 faceId/edgeId、GLB 和 PMI 渲染坐标系，判断是否能从当前资产反向定位原标注。
7. 输出 `图形PMI现状审查报告.md`，包括代码路径、可复现日志、能力矩阵、实际样本、待确认项、最小改造范围与回归基线。不能用模拟输出声称实际解析成功。

### 3.1 根因决策表

| 实际证据 | 下一步 |
|---|---|
| 源文件有语义 PMI，但现有 DTO 无具体值 | 补语义读取及序列化，保留原生语义优先级 |
| 源文件有文本，当前仅输出线条 | 读取文本实体和引用链，按规则解析 |
| 源文件只有线条/网格 | 启动图形投影、矢量识别及 OCR |
| 三维显示正常但没有单标注 ID | 先补标注分组及源 ID，不能直接按屏幕连通区域冒充分组 |
| 只存在部分图形或读取器不支持 | 明确 partial/unsupported，人工处理，必要时扩展底层读取 |
| CATPart 转换丢失信息 | 记录原生与转换产物差异，修复转换或读取能力；继续可独立推进的 STEP 分支 |

## 4. 原始 STEP 文本及语义提取（GPMI-02）

检查普通 Part 21 STEP 的 `FILE_SCHEMA` 及以下实体。协议不代表实际标注存在性；实体名称不代表已获得有效制造值。通过 STEP 解析对象或合规解析器遍历引用，不使用一条正则解析整个 STEP 文件（需支持跨行、嵌套、复杂实体、转义和循环引用）。

| 实体或线索 | 检查目标 |
|---|---|
| DIMENSIONAL_SIZE / DIMENSIONAL_LOCATION | 原生尺寸语义 |
| PLUS_MINUS_TOLERANCE | 偏差表达 |
| GEOMETRIC_TOLERANCE 及子类型 / DATUM* | 公差和基准 |
| DRAUGHTING_CALLOUT | 标注分组、名称及组成元素，名称不一定是真实文字 |
| TEXT_LITERAL / TEXT_LITERAL_WITH_ASSOCIATED_CURVES | 可能保留的文本和相关几何 |
| ANNOTATION_TEXT_OCCURRENCE | 文本表现引用 |
| ANNOTATION_CURVE_OCCURRENCE / POLYLINE | 曲线与多段线表现 |
| TESSELLATED_ANNOTATION_OCCURRENCE | 网格化表现 |
| ANNOTATION_PLANE / DRAUGHTING_MODEL | 标注平面与视图 |
| DRAUGHTING_MODEL_ITEM_ASSOCIATION | 图形、语义或几何引用关系 |

保留原始实体 ID、字符串（含 STEP Unicode 转义解码前后）、引用路径、来源及单位。若文本只是实体名称、标签或不完整描述，不能直接认定为原标注全文。对于 CATPart，以现有 SDK 或其实际中间格式的读取能力为准，不假定同样存在上述 STEP 实体。

OCCT 相关入口可参考 `STEPCAFControl_Reader`、`XCAFDoc_DimTolTool`、`GetGDTPresentations`、标注对象的 `GetPresentation`/`GetPlane`（实际对象和版本可能不同）、`GetRefShapeLabel`。通过最小探针检查接口是否存在并可用；纯图形 PMI 可能不对应语义尺寸标签，必须检查现有图形输出及底层实体，不只统计 DimensionLabels。具体签名以项目安装版本头文件和编译测试为准。

## 5. 单标注分组及二维投影（GPMI-03～05）

### 5.1 标注分组

优先使用源 callout、原生标注 ID 或 XDE 表现分组。一个标注可含文字、箭头、引线、延伸线、框线、多个文本行及复合公差框；不能按线段数、连通域数量或 OCR 文本框数量计算标注数。相同文字的两个位置是不同标注；语义和图形为同一标注的两个表现时按源引用去重。无可靠分组时保留候选组、组成元素和分组置信依据，必要时允许人工拆分/合并。

建议统一表现适配器字段（不替换已有资产格式）：`annotationId`、`modelRevisionId`、`sourceEntityIds`、`primitives`（线、弧、轮廓、三角面等）、`plane`、`captureIds`、`anchorPoints`、`leaderPaths`、`sourceReferences`、`worldFromSource`、`units`、`assetId`。图形顶点和三角索引不得充当 CAD 拓扑面 ID。

### 5.2 投影算法

使用标注自身的平面而非当前浏览器相机。已知原点 O、单位方向 U、V、法向 N，先将每个点 P 转为同一坐标系，再计算：

```text
x = dot(P - O, U)
y = dot(P - O, V)
z = dot(P - O, N)  // 平面外误差，不能静默丢弃
P_world = O + x*U + y*V + z*N
```

- 优先源标注平面及其方向；无平面时可以拟合主要文字/框线点集并验证残差。阈值结合模型单位和标注尺度配置，拟合不可靠时标为待处理。
- 检查 U/V 正交、单位化、坐标手性和装配实例变换；确保文字不镜像。无法确定阅读方向时保留旋转候选（0/90/180/270 度或实际方向），不要盲目翻转。
- 保留标注引线及其三维锚点；非共面引线可独立投影或保存原空间路径，不强行与文字平面拟合。
- 曲线离散应保留字符轮廓和细小符号；保留原始曲线及离散精度。网格化填充字符应保留内孔，不将每个三角边当成笔画。
- 保存二维到世界的变换和图像像素到二维的逆变换，保证 OCR 框和源标注可回溯。
- 针对多平面/多视图标注，按原始表示分组输出，不将非共面文本压成一张图。

### 5.3 输出策略

每个标注生成原始二维 SVG（保留分组、路径和绘制属性），同时生成 OCR 专用 PNG；背景纯白，前景清晰，四周留白，按文字高度自适应分辨率。建议以字符高度 48～96 px 作为首轮试验参数，而非生产固定值；对细小上下偏差和中文技术要求使用多尺度。保持宽高比，不因固定画布压缩字体。

输出原图与处理图两个版本：原图保留框线、箭头、符号；OCR 处理图可在已识别框线/引线时生成去线副本。不得修改原始矢量资产。安全解析 SVG（禁止脚本、外部资源与不可信链接）；限制尺寸、点数和内存，异常可降级。无需对整个 Three.js 模型截图进行 OCR。

建议资产布局（按现有文件存储适配）：

```text
<modelRevisionId>/pmi/<annotationId>/
  source-reference.json
  presentation.svg
  projection.json
  original.png
  ocr-input.png
  recognition.json
```

## 6. 识别引擎设计（GPMI-06、09、10）

### 6.1 多通道识别优先级

| 通道 | 输入 | 输出及处理 |
|---|---|---|
| native_semantic | 源原生语义 | 精确提取，校验后进入原有流程 |
| source_text | 可证实属于该标注的文本 | 原始文本与确定性语法候选，保留引用 |
| vector_match | 矢量路径、轮廓、拓扑 | 工程符号、框格、上下偏差结构候选 |
| ocr | 局部 PNG | 字符/文本框、模型分数及候选 |
| vision_assist | 局部图像及有限上下文 | 复杂标注/中文文本候选，不自动确认 |
| manual | 原始证据及用户输入 | 审核值、来源和历史 |

原生语义与 OCR 不一致时保留两个来源并提示冲突，不能自动用 OCR 覆盖原生结果。多通道一致仅增加证据，不自动提升为已确认。

### 6.2 PaddleOCR + OpenCV 本地服务

PaddleOCR 负责中文、数字、英文识别；OpenCV 负责图像预处理、连通域、轮廓、框线和局部字符分割。通用 OCR 对工程符号并非专用模型，不应把其输出的 O/0、I/1、H/h、正负号和小数点直接视为可靠制造数据。

执行步骤：固定可复现版本和模型权重；先运行单标注基线；适当启用文本检测或直接识别已知 ROI；对上下偏差、基准和符号分别处理；返回原始框坐标、文本、分数（若 API 支持）及模型版本。默认本地模型目录、禁用联网下载；按内网环境测试完全断网启动。不要在每次请求中重新加载模型。CPU 可先验证，是否引入 GPU 由真实吞吐和内存决定。

图像预处理候选：灰度化、适应性二值化、轻量去噪、适当膨胀/细化、按标注平面纠正方向。对微小点、正负号和细线先做保留测试；禁止全局形态学处理导致小数点和公差符号消失。原图和预处理图识别结果冲突时保留并复核。

### 6.3 工程符号模板库

建立可编辑 JSON 索引 + SVG 或矢量特征模板；模板依据厂内实际执行的 GB/T、ISO 或 ASME 制图/公差标准及版本，不使用普通 Unicode 字形冒充标准工程符号。不同标准和 CATIA 字体可能存在差异。

| 类别 | 识别内容 |
|---|---|
| 尺寸符号 | 直径、半径、球径/球半径、角度、正负号、深度、数量、倒角、螺纹 |
| 形状公差 | 直线度、平面度、圆度、圆柱度 |
| 方向公差 | 平行度、垂直度、倾斜度 |
| 位置公差 | 位置度、同轴度/同心度、对称度（按适用标准区分） |
| 跳动与轮廓 | 圆跳动、全跳动、线轮廓度、面轮廓度 |
| 修饰符 | 直径/球形公差带、最大/最小实体要求、独立要求及其他标准相关修饰符 |
| 粗糙度 | 基本符号、去除材料、禁止去除材料、纹理方向及附加要求 |
| 基准 | 基准框、基准目标、共用基准及引用顺序 |

模板匹配建议结合归一化轮廓、曲线拓扑、角度、相对比例、内外轮廓、关键点和图形所在单元格。先实现最常见符号；复杂样式允许 unknown。负例重点测试直径符号与数字0、圆度与普通圆圈、同轴度与位置度、单/双跳动箭头等。模板必须有实际正负例测试后才能标为支持。

### 6.4 形位公差框及复杂版面

识别外框与内部竖线/横线，将单元格按行列顺序分割；第一个单元格通常为公差类型，后续可能为公差带形状、值、修饰符及基准序列。保留复合框多行、共享基准、重复值和单元格边界；不得按单行空格拆分复杂框。框线破损、嵌套或无法确定阅读顺序时提交候选及原图。上下叠放尺寸偏差依据相对位置分别识别，不能凭数值大小猜测哪一个是上偏差。基准目标及共同基准不要自动拆成无关单字母。

## 7. 制造语义解析规则（GPMI-07、08、14）

下表为识别类别、预期字段和典型风险，例子均为说明而非真实样本结果。类别编码与原 PMI01～PMI16 定义保持兼容，不另建重复的业务分类。

| 类别 | 示例 | 结构化字段 | 识别规则及限制 |
|---|---|---|---|
| PMI01 线性尺寸 | 50±0.1 | nominalValue, upperDeviation, lowerDeviation, unit | 保留正负号，±展开为上下偏差；区分参考尺寸、理论正确尺寸 |
| PMI02 直径 | Φ32.5 H8 | nominalValue, fitDesignation, unit | Φ/Ø 识别；H/h 大小写不能互换；未知偏差留空 |
| PMI03 半径 | R1 | nominalValue, radiusType | 区分 R、SR、直径符号；抛光等附加要求独立保留 |
| PMI04 角度 | 45° | angleValue, unit | 度、分、秒及弧度不可混淆 |
| PMI05 尺寸公差 | +0.02/-0.01 | upperDeviation, lowerDeviation | 保留叠放位置、零值和单边公差；极限尺寸不是偏差 |
| PMI06 形状公差 | 圆柱度 0.01 | type, value, zoneShape, modifiers | 按符号识别；无基准时不编造 |
| PMI07 方向公差 | 垂直度 0.03 A | type, value, datumSystem | 保留基准顺序及修饰符 |
| PMI08 位置公差 | 同轴度 Φ0.05 A | type, value, zoneShape, datumSystem | 根据公差框及标准区分同轴/同心/位置度 |
| PMI09 跳动公差 | 全跳动 0.02 A | type, value, datumSystem | 区分单箭头和双箭头，保留原始框 |
| PMI10 基准 | A / A-B | label, datumGroup, references | 区分基准定义和公差中的基准引用 |
| PMI11 粗糙度 | Ra 0.8 | parameter, value, unit, materialRemovalRequirement | 通常 μm；裸数值需标准证据，不默认 Ra |
| PMI12 螺纹 | M20×1.5-6H | nominalDiameter, pitch, toleranceClass | 保留完整螺纹标记；不可将 M 与公差修饰符混淆 |
| PMI13 热处理 | HRC35～44 | hardnessScale, min, max, treatmentText | 硬度不是热处理工艺本身；不能由硬度反推淬火方案 |
| PMI14 表面处理 | 镀铬 | rawText, treatmentType, thickness | 仅提取有证据的要求和数值 |
| PMI15 通用技术要求 | 未注粗糙度 Ra3.2 | rawText, applicability, requirement | 保留原文、标准版本和适用范围；未注要求不覆盖明确局部要求 |
| PMI16 其他 | 无法归类的工程符号 | rawText, unresolvedFields | 不丢弃，人工分类 |

补充：数量（4×Φ8）、极限尺寸、深度、倒角（C1、1×45°）、参考尺寸、理论正确尺寸等作为尺寸子类型或修饰字段处理。区分乘号与字母 x、逗号小数和分隔符、数字 0 与字母 O，保留原始形式。只有在上下文和标准明确时才执行规范化。对于 fitDesignation（如 H8、h6），仅在已确认适用标准及尺寸段、具有合法可核查公差表时推导数值偏差，并记录表版本和计算来源；没有证据时保持 null。

粗糙度需要识别基本符号、横线或圆圈所表达的材料去除要求，保留 Ra/Rz 等参数、数值、评价条件/滤波等实际可见信息。`0.8` 未写 Ra 时不得无条件补为 Ra0.8；粗糙度参数单位与模型长度单位分别记录。文字技术要求应保留完整中文原文、条款编号、否定词、标准号及适用条件，AI 可辅助拆分字段但不得生成原文没有的内容。

## 8. 可编辑 JSON 识别规则库

现有轴类加工特征库用于定义加工特征；新增 PMI 规则配置用于定义制造标注识别，两者不可混用。沿用现有 JSON 编辑、版本、启停及校验机制（若尚不具备则增量实现），不要另建重复的全局特征库。算法在程序实现，规则 JSON 只引用已注册的安全处理器，不执行任意用户脚本、动态 eval 或不受限制的正则。配置变更后先校验 Schema、模板可用性及回归样本，保留历史版本和回滚能力。

建议规则文件示例（适配既有 Schema 后使用）：

```json
{
  "schemaVersion": "1.0",
  "ruleId": "GPMI-DIAMETER-FIT-001",
  "categoryCode": "PMI02",
  "name": "直径及配合公差带识别",
  "enabled": true,
  "priority": 100,
  "handlerId": "parseDiameterFit",
  "inputs": ["source_text", "vector_match", "ocr"],
  "symbolTemplateIds": ["SYM-DIAMETER"],
  "requiredFields": ["nominalValue", "fitDesignation"],
  "optionalFields": ["upperDeviation", "lowerDeviation", "unit"],
  "validationIds": ["positive_nominal", "fit_case_sensitive", "geometry_nominal_check"],
  "reviewRequired": true,
  "standardProfileId": null,
  "testCaseIds": ["GTC-01", "GTC-03", "GTC-04"],
  "revision": 1
}
```

```json
{
  "schemaVersion": "1.0",
  "ruleId": "GPMI-GDT-COAXIAL-001",
  "categoryCode": "PMI08",
  "name": "同轴度候选识别",
  "enabled": true,
  "priority": 100,
  "handlerId": "parseFeatureControlFrame",
  "symbolTemplateIds": ["SYM-CONCENTRIC-CIRCLES"],
  "requiredFields": ["geometricTolerance.type", "geometricTolerance.value"],
  "optionalFields": ["geometricTolerance.zoneShape", "geometricTolerance.datumSystem", "geometricTolerance.modifiers"],
  "validationIds": ["non_negative_tolerance", "datum_reference_check", "standard_profile_check"],
  "reviewRequired": true,
  "standardProfileId": null,
  "testCaseIds": ["GTC-05", "GTC-06"],
  "revision": 1
}
```

标准配置独立管理，例如标准号、版本、适用标注类别、单位规则、同义符号、数值查询表和来源；未确认版本时不得用默认标准推断制造要求。符号模板索引包含 `templateId`、`categoryCode`、`variant`、`assetId`、`standardProfileId`、`revision`、正负样本引用。规则启停不删除原有标注和人工确认值；重跑产生新候选版本。允许人工增加符号或规则，但未实现的 handler 不能标成自动识别可用。

## 9. 统一数据模型与证据管理

兼容原 PMI 文档的 annotationId、modelRevisionId、annotationType、representationTypes、dimension、geometricTolerance、datum、surfaceTexture、references、featureLinks、presentation、source、parseStatus、mappingStatus、confirmationStatus、issues、revision 等字段。下例用 `recognition` 与 `confirmedValue` 表示图形语义候选及审核快照；最终字段名应由现有 DTO 和数据库审查决定。原始图形仍为 graphic，不能因 OCR 解析后改成 semantic。

### 9.1 图形直径标注实例示例

```json
{
  "annotationId": "PMI-001",
  "modelRevisionId": "MR-001",
  "annotationType": "diameter_dimension",
  "categoryCode": "PMI02",
  "representationTypes": ["graphic"],
  "rawText": null,
  "displayText": "Φ32.5 H8",
  "dimension": null,
  "geometricTolerance": null,
  "datum": null,
  "surfaceTexture": null,
  "source": {
    "format": "STEP",
    "protocol": "AP203-ed2",
    "adapterId": "example-step-adapter",
    "sourceAnnotationId": "example-callout-123",
    "sourceEntityIds": ["#123", "#124"]
  },
  "presentation": {
    "status": "available",
    "assetId": "pmi-original-001",
    "projectionAssetId": "pmi-projection-001",
    "coordinateSystemId": "CS-MODEL",
    "captureIds": []
  },
  "recognition": {
    "status": "candidate",
    "attemptId": "RUN-001",
    "sourceKind": "graphical",
    "method": "ocr_and_vector_rule",
    "ruleId": "GPMI-DIAMETER-FIT-001",
    "ruleRevision": 1,
    "modelVersion": null,
    "observedText": "Φ32.5 H8",
    "candidateValue": {
      "nominalValue": 32.5,
      "unit": "mm",
      "fitDesignation": "H8",
      "upperDeviation": null,
      "lowerDeviation": null
    },
    "fieldEvidence": {
      "nominalValue": {"method": "ocr", "assetId": "pmi-projection-001", "score": null},
      "fitDesignation": {"method": "ocr", "assetId": "pmi-projection-001", "score": null}
    },
    "alternatives": [],
    "checks": [
      {"code": "NOMINAL_GEOMETRY_MATCH", "status": "pass", "measuredValue": 32.5, "unit": "mm"},
      {"code": "FIT_STANDARD_UNCONFIRMED", "status": "pending"}
    ]
  },
  "references": [],
  "featureLinks": [
    {"featureId": "MF-003", "method": "candidate_geometry_match", "status": "pending"}
  ],
  "parseStatus": "graphic_only",
  "mappingStatus": "candidate",
  "confirmationStatus": "pending",
  "confirmedValue": null,
  "issues": [],
  "revision": 1
}
```

示例中原始文本为空，因为文字由图形识别而来；原生 `dimension` 为空，避免待审核候选被旧工艺接口误用。`displayText` 为识别显示文本，不冒充源文本。真正的 OCR 分数与模型版本在运行时记录，不使用虚构分数。确认后的值写入已有业务认可字段或独立已确认投影，并保留来源 `graphical`/`manual`，不得伪造原生语义。用户修改必须保留修改前后内容、依据、审核人、时间和版本。

### 9.2 形位公差候选示例

```json
{
  "type": "coaxiality",
  "value": 0.05,
  "unit": "mm",
  "zoneShape": "diametrical",
  "modifiers": [],
  "datumSystem": [
    {"order": 1, "label": "A", "datumAnnotationId": null, "modifiers": []}
  ],
  "rawFrame": "◎ | Φ0.05 | A",
  "sourceKind": "graphical",
  "confirmationStatus": "pending"
}
```

`rawFrame` 是识别转写示例，不是源文件中的原生字符串；实际应另存原框格几何、单元格及证据。若适用标准或符号不明确，类型留为候选或 unknown；基准 A 未匹配到定义时保持未解析引用，不能自动创建虚假基准。

### 9.3 粗糙度候选示例

```json
{
  "parameter": null,
  "value": 0.8,
  "unit": null,
  "materialRemovalRequirement": null,
  "manufacturingMethod": null,
  "observedText": "0.8",
  "sourceKind": "graphical",
  "issues": ["ROUGHNESS_PARAMETER_UNCONFIRMED", "ROUGHNESS_UNIT_UNCONFIRMED"],
  "confirmationStatus": "pending"
}
```

若明确读到 Ra 和 μm，或适用标准能证明其单位和默认含义，可在对应证据字段中记录并形成候选。只有裸数值时不能无条件填写 Ra、μm 或加工方法。

### 9.4 状态分离与重跑

| 维度 | 建议状态 | 说明 |
|---|---|---|
| 原生解析 | parsed / partial / graphic_only / unsupported / failed / unknown | 继承原 PMI 规范，不因 OCR 改为原生 parsed |
| 识别任务 | queued / running / succeeded / partial / failed / cancelled | 工程执行状态，不等于识别正确 |
| 语义候选 | not_attempted / candidate / ambiguous / unreadable / conflict / not_applicable | 图形恢复结果 |
| 关联 | exact / candidate / ambiguous / unlinked / not_applicable | 引用证据可靠性 |
| 人工确认 | pending / confirmed / corrected / rejected | 关键制造信息的审核状态 |

置信分数必须标明算法及模型来源，不能跨模型直接比较或解释为正确率；如没有分数就为 null。可以将候选分为优先审核/普通审核/疑难审核，但不得以某个 OCR 阈值自动通过关键公差。重跑生成新 attempt，旧人工审核结果继续保留；模型版本、原始标注内容或关联对象变化时提示重新核验，不自动沿用过期审核。保存变更差异和审计记录。

## 10. 几何交叉校验与加工特征关联（GPMI-11、12）

### 10.1 校验项

| 内容 | 方法 | 处理 |
|---|---|---|
| 直径/半径 | OCCT 精确圆柱、圆弧或球面参数 | 比较与标注名义值；差异告警 |
| 长度/深度/槽宽 | 已关联面、轴向位置或有效测量对象 | 明确被测对象和测量方式，不能用整体包围盒代替 |
| 角度 | 对应轴线/平面夹角 | 注意补角、方向与单位 |
| 公差带与偏差 | 语法、标准表、上下偏差关系 | 必须有标准及尺寸段证据；0有效 |
| 形位公差 | 符号、数值、修饰符、引用及基准顺序 | 检查完整性，不能从名义模型推导允许公差 |
| 粗糙度/热处理 | 标注原图、适用标准及明确技术要求 | 不从几何或颜色反推 |
| 基准/技术要求 | 源引用、作用范围及原始文本 | 不覆盖局部明确要求 |

例如识别 `Φ325 H8`，而被测内孔直径 32.5 mm，应触发小数点疑似丢失告警和重新识别；不能直接改写为 `Φ32.5 H8` 并自动确认。几何比较容差属于计算误差容差，不是制造公差；设计模型有时以非名义尺寸建模，应保留两者差异。

### 10.2 关联优先级

1. 现有原生引用或 XDE 几何标签 → 本次模型原始拓扑索引 → 已有几何面/边/点 ID。
2. 保留多个被测对象、参考基准、构造几何、整体零件、区域等不同角色；使用原有加工特征实例的 primary/reference/transition 面集合进行关联。
3. 无可靠源引用时，可利用三维锚点、引线端点、标注平面、几何类型、法向和尺寸一致性筛选候选；记录所有合理候选，不根据最近距离自动确认。
4. 两个同直径轴颈、多个同轴孔、尺寸跨两个面、共用基准等必须保留歧义及多对象引用，支持人工选择。
5. GLB 三角面序号只能用于当前渲染映射，不是持久化 CAD 拓扑 ID。几何修复、模型重导或坐标变换后核验映射，避免错误绑定。
6. PMI 可能是整件通用技术要求，不要求全部绑定单一加工特征；明确作用域，不能把全局粗糙度覆盖每个明确标注的局部值。

加工特征库 JSON 保持原有定义；零件级特征实例只保存 PMI 引用和已确认制造要求的业务投影。识别规则库不存入真实生产零件的标注值。

## 11. 前端交互及业务工作流（GPMI-13）

复用现有三维查看器及 PMI 显示层，在同一文件解析与特征分析节点增加“PMI 识别与确认”能力，不新建与现有工作流割裂的页面。保留原始三维标注位置、颜色、引线及视图；识别后重建文字或标注须使用独立图层并注明为系统生成。原始图形与重建结果可独立切换，防止重叠。

| 区域 | 功能 |
|---|---|
| 三维模型 | 保持现有旋转、平移、拾取及 PMI 显隐；点击标注定位对应图形和候选面 |
| PMI 列表 | 类型、原始/识别文本、语义候选、识别来源、确认状态、关联状态、告警 |
| 标注详情 | 左侧原始二维投影，可放大；右侧结构化字段、证据、候选与校验结果 |
| 工程符号编辑 | 可选受支持符号、公差框、基准顺序、修饰符；保留不可识别部分 |
| 关联操作 | 支持选面、选边、选多个特征及整件作用域；可取消错误关联 |
| 人工确认 | 确认、修正、拒绝、补充、重新识别；记录审核依据及版本 |
| 汇总 | 按原始标注实例计数；分别显示有原生语义、图形候选、待处理、已确认、未关联和失败 |

页面操作建议：点击原三维标注 → 自动切换选中项 → 展示独立投影及候选 → 用户核对原图 → 修改字段或关联 → 保存审核 → 更新加工特征制造要求视图。支持按未确认、冲突和未关联过滤；批量执行识别可以，但不能无差别批量确认关键制造值。

当标注已存在但识别失败时，显示“有图形标注，语义待识别/待确认”，而不是“没有标注”。当源文件确无标注或用户新增制造要求时，走既有人工补充路径并标记人工来源。工艺路线生成前，检查相关关键制造要求和关联是否已确认；缺失或冲突时提示具体项目，按现有工作流规则处理，不让智能体使用未审核候选作为已确定的设计输入。

## 12. 服务接口、存储及运行约束

以下为候选接口命名，开发必须先检查现有 API 并优先复用。不要凭文档示例改动已有上传契约。

| 操作 | 建议请求 | 关键结果 |
|---|---|---|
| 查看诊断 | GET /models/{modelRevisionId}/pmi/diagnostics | 各来源、阶段数量、问题、支持范围 |
| 启动识别 | POST /models/{modelRevisionId}/pmi/recognition-jobs | jobId、任务范围、状态 |
| 查看任务 | GET /pmi/recognition-jobs/{jobId} | 进度、分项状态、失败原因 |
| 查看详情 | GET /models/{modelRevisionId}/pmi/{annotationId} | 原图、候选、证据、版本、关联 |
| 重新识别 | POST /models/{modelRevisionId}/pmi/{annotationId}/recognition-jobs | 新 attempt，不覆盖确认记录 |
| 保存审核 | POST /models/{modelRevisionId}/pmi/{annotationId}/reviews | 审核动作、字段修正、依据、预期版本 |
| 保存关联 | 按现有几何关联 API 扩展 | 关联角色、对象 ID、证据和审核记录 |

数据存储沿用 Java/MySQL 和文件存储。结构化数据可使用现有 JSON 字段或关系表扩展，索引模型版本、标注 ID、类型、状态和修订。大型 SVG、PNG、曲线、网格及原始日志存独立受控资产，不放入巨大 API 返回。保存源文件哈希、投影算法版本、OCR 权重版本、规则版本、执行时间和审核历史。缓存键包含模型版本、原始标注哈希及识别器/配置版本。重复请求应幂等，人工审核与重跑使用事务及乐观版本检查，禁止覆盖他人最新编辑。

批量识别支持按标注增量执行、失败重试、并发限制、超时及取消；某条标注失败不应导致整个几何解析及查看器不可用。依赖和模型权重预先离线安装，记录授权及校验哈希；严禁外发厂内数据。对 STEP 实体图遍历、SVG、PNG、OCR 请求设置资源限制，防止异常文件耗尽内存；不允许直接读取用户任意路径。视觉 AI 如需启用，应只使用经过批准的本地或合规服务，输入最小化，输出必须通过 Schema 及人工审核。

## 13. AI 开发任务及执行顺序

下表为必须提交的实际开发任务，不是已完成能力。GPMI-01 审查后，根据证据决定哪些任务需要补做、复用或降级。每阶段提交变更清单、代码、运行日志、测试输出和已知限制；不能用演示 JSON 代替真实模型测试。

| 任务 | 优先级 | AI 实施内容 | 验收证据 |
|---|---|---|---|
| GPMI-01 | P0 | 审查两条解析链、现有图形资产、真实源文件及参考文档 | 审查报告、原始实体和实际中间 JSON、复现记录 |
| GPMI-02 | P0 | 检查源语义、文字、字符编码及关联；优先修复直接读取 | 真实文件探针结果、文本与源引用、支持矩阵 |
| GPMI-03 | P0 | 单标注分组、ID、表现元素及引用适配 | 多标注、相同文字、复合标注、去重测试 |
| GPMI-04 | P0 | 标注平面、坐标变换、投影方向和可逆映射 | 不同坐标、旋转、镜像、非共面测试及误差报告 |
| GPMI-05 | P0 | 生成原始 SVG/PNG 和处理图，保存资产 | 独立标注图可读、无截断、可回溯原三维位置 |
| GPMI-06 | P0 | PaddleOCR/OpenCV 本地识别基线，固定依赖和权重 | 离线运行、字符识别输出、分数、性能及失败记录 |
| GPMI-07 | P0 | 尺寸、公差、配合、正负偏差、单位解析 | 真实和合成正负例、大小写、零值、小数点测试 |
| GPMI-08 | P0 | 粗糙度符号及数值识别 | Ra/Rz、裸数值、材料去除要求、未知状态测试 |
| GPMI-09 | P0 | 常用工程符号模板库和 JSON 规则校验 | 正负例、标准配置、模板版本及规则启停回归 |
| GPMI-10 | P0 | 公差框结构、符号、基准和修饰符识别 | 多单元格、复合框、基准顺序、歧义测试 |
| GPMI-11 | P0 | 关联几何量交叉校验及冲突报告 | 名义尺寸差异、小数错误、不自动改写的测试 |
| GPMI-12 | P0 | PMI 与几何、加工特征的引用映射 | 确定/候选/歧义、多面和整件作用域测试 |
| GPMI-13 | P0 | 后端状态持久化、前端审核、工作流门禁 | 审核、修改、拒绝、重跑留痕、旧功能回归 |
| GPMI-14 | P1 | 中文通用技术要求、材料/硬度/表面处理文本 | 保留原文、否定词、范围及标准号；人工复核 |
| GPMI-15 | P1 | 复杂标注本地 AI 辅助语义候选（可选） | 与规则/OCR对照、Schema校验、证据和脱敏约束 |
| GPMI-16 | P0（上线前） | 真实图形/语义 PMI 对照、完整回归与验收 | 测试集、逐项结果、指标、失败案例、限制及回滚 |

建议实施批次：① GPMI-01～02 定位现状；② GPMI-03～05 打通单标注图形证据链；③ GPMI-06～10 实现常用语义；④ GPMI-11～13 接入审核和工艺工作流；⑤ GPMI-14～16 扩展与回归。GPMI-09 的模板库与规则 JSON 可在投影输出确定后并行开发。P1 不阻塞 P0 基础识别，但未实现类别必须可明确提示并人工处理。

### 13.1 可直接交给 Codex/AI 的执行指令

> 阅读仓库 AGENTS.md、现有 CAD/AFR/PMI 技术设计及本文。先执行 GPMI-01、02，复现当前图形 PMI 能显示但公差、粗糙度不能结构化的问题。查明真实解析器、源标注形式、已有数据及丢失阶段；不要假定所有标注都是纯曲线，也不要重构已有查看器和特征库。提交可复现审查报告后按任务表增量开发，优先原生语义和源文本，纯图形再走独立投影、OCR、工程符号、结构化规则、校验与人工确认。所有示例均需适配已有 DTO、接口和目录。对每个开发任务提供真实测试、变更记录、已知限制；不伪造识别结果，不覆盖已审核记录，不外发厂内文件。若缺少真实样本、某库不支持或标准配置未确定，明确说明，使用公开样本推进可独立验证部分，并保留人工处理入口。

## 14. 测试用例及验收标准

### 14.1 样本集

- A：厂内获准使用的 AP203 ed2 图形 PMI 轴类/活塞杆，优先保留同一 CATPart 与导出 STP 对照及人工标注清单。
- B：NIST PMI 测试模型，选择已确认有语义和图形 PMI 的样本，使用 SFA 建立独立基准。不能只凭 AP242 文件名假定其标注完整。
- C：图形-only 或经明确验证的图形表现测试文件；如果人工制作 SVG/PNG 进行单元测试，必须标注为合成样本，不冒充真实 CAD 读取结果。
- D：之前生成的 5 个无 PMI 活塞杆 STEP 模型，用于无标注负例和原有几何、AFR、GLB 回归，不用于声称 PMI 识别准确率。
- E：旋转、缩放、不同字体、框线缺损、小数点、重叠、中文和复合公差框测试；训练/调参样本与最终真实测试样本分开。

真实基准至少包含标注 ID/定位证据、完整原图、人工核对转写、各字段、单位、关联几何对象、适用标准和不确定项。未确定字段不要强制写入错误标准答案。

### 14.2 核心用例表

| 编号 | 输入或场景 | 预期结果 |
|---|---|---|
| GTC-01 | Φ32.5 H8 | 名义值 32.5、H8 保持大写；无标准表时偏差为空 |
| GTC-02 | 50±0.1 / +0.02/-0.01 | 上下偏差、正负号和位置准确，保留原文 |
| GTC-03 | Φ40 h6 与 Φ40 H6 | 不混淆大小写和不同公差带 |
| GTC-04 | OCR 得 Φ325，几何为 32.5 | 告警并待确认，不静默改值 |
| GTC-05 | ◎ / Φ0.05 / A 公差框 | 符号、直径型公差带、数值、基准候选分别识别 |
| GTC-06 | 位置度、同轴/同心、圆度、圆跳动等相似符号 | 保留候选及适用标准，不强制错误分类 |
| GTC-07 | 多行复合框、A-B、A/B/C 顺序及实体要求 | 保留分组、顺序和修饰符，未知项待审 |
| GTC-08 | Ra 0.8 / Rz 6.3 | 正确参数与数值，单位来源明确 |
| GTC-09 | 粗糙度符号仅 0.8 | 保留值；Ra/单位等未知不擅补 |
| GTC-10 | 粗糙度带横线或圆圈 | 区分去除/禁止去除材料候选，必要时人工确认 |
| GTC-11 | R1 抛光、M20×1.5、4×Φ8 | 分离尺寸、数量、螺纹及附加要求 |
| GTC-12 | HRC35～44、未注粗糙度、标准号及否定要求 | 保留完整原文、范围和单位，不推断实际工艺 |
| GTC-13 | 已有原生语义，同时有图形 OCR 结果 | 同一标注不重复计数；原生优先，冲突可追溯 |
| GTC-14 | 图形中保留原始文本实体 | 优先文本提取，不强制 OCR |
| GTC-15 | AP203 ed2 纯图形 PMI | 原始图形仍可展示，候选与原生语义分离 |
| GTC-16 | 旋转、镜像、不同标注平面、装配变换 | 正确方向和逆映射；无法确定则提示 |
| GTC-17 | 网格化字符、细小小数点和上下偏差 | 不丢细节，输出原图和处理图对照 |
| GTC-18 | 两条相同标注、重叠标注、多图形表现 | 保留正确分组和 ID，不按相同文本去重 |
| GTC-19 | 两个同径面、跨面尺寸、无源引用 | 保留多对象或歧义，不按最近面自动确认 |
| GTC-20 | 人工修正后重跑、不同规则版本 | 保存旧审核及差异，不覆盖确认值 |
| GTC-21 | 无 PMI 的原五个 STEP 模型 | 无虚假 PMI，原几何解析、特征和查看器正常 |
| GTC-22 | OCR 超时、库不支持、损坏图形 | 失败或部分成功、可重试、人工入口可用 |
| GTC-23 | 已解析候选但未确认 | 工艺推理不得当作已确认设计要求 |
| GTC-24 | 断网启动、批量识别、用户并发修改 | 本地推理、资源限制、版本冲突处理及审计 |
| GTC-25 | 同源 CATPart 与 STP | 对比标注内容、表现、引用及实际支持差异 |

### 14.3 指标与验收门槛

分别统计源 PMI 存在性、标注分组 precision/recall、投影成功率、字符错误率 CER、标注全文准确率、类型准确率、各关键字段精确匹配率、整条标注字段完整正确率、几何关联准确率、待审/失败比例、单条及整件识别耗时。关键字段统计包括小数点、符号、大小写、单位、上下偏差、基准顺序、修饰符；不能只报 OCR 字符准确率。源原生语义、源文本、纯图形和人工值分开统计。对于未知、未支持、低质量样本公开数量及分母，不能排除失败样本后宣称全文件识别率 100%。

建议第一轮先建立真实基线，再由项目负责人根据样本类型与工艺风险确认量化目标；不能在未跑真实样本前承诺 95% 或 99% 识别率。固定单元测试的已声明支持类别须通过正负例；真实样本所有关键制造字段必须逐项可核验，不能自动通过有歧义的候选。以下为上线阻断项：伪造制造值、大小写或小数点错误未提示却进入工艺、未确认候选被消费、错误确定性关联、原始图形或引用丢失、人工数据被覆盖、原有 CAD 上传/几何/三维展示失效、数据外泄。

最终报告包含每个真实样本的预期与实际值、差异、方法、审核前后结果、失败截图、运行配置、版本和回归结果。对暂不支持的复杂符号给出降级和人工操作步骤，不以合成图片的正确识别替代真实文件验收。

## 15. 推荐项目结构与交付物

以下为逻辑模块示例；以实际仓库为准，不强制新建重复目录。

```text
cad-service/
  pmi/
    source-audit/
    presentation-adapter/
    projection/
    recognition/
      text/
      vector/
      ocr/
      frame/
    semantic-rules/
    validation/
    mapping/
    tests/
  resources/
    pmi-rules/
    symbol-templates/
    standard-profiles/
frontend/  # 复用既有 PMI 查看器和审核面板
backend/   # 复用任务管理、PMI API、持久化和权限
docs/technical/
  graphical-pmi-semantic-recognition-v1.0.md
```

交付清单：现状审查报告；真实数据适配及投影代码；规则 Schema、符号模板和处理器注册表；本地 OCR 安装、模型权重及启动说明；接口/数据迁移/权限说明；三维查看器与审核功能；标准测试集及逐项验收报告；故障诊断和回滚方式；原有文档的增量更新。若现有 PMI 设计文档已记录 GPMI 内容，应链接本文而非复制重复规则。

## 16. 技术参考与当前待验证事项

以下资料用于实施核对，不代表项目已采用对应版本或已完成兼容性测试。

- OCCT STEP 用户指南（图形 PMI 支持及限制）：https://github.com/Open-Cascade-SAS/OCCT/blob/master/dox/user_guides/step/step.md
- OCCT STEP 官方项目 Wiki：https://github.com/Open-Cascade-SAS/OCCT/wiki/step
- OCCT API 文档入口（核对实际安装版本）：https://dev.opencascade.org/doc/overview/html/
- NIST STEP File Analyzer and Viewer：https://www.nist.gov/services-resources/software/step-file-analyzer-and-viewer
- NIST 图形 PMI 查看示例：https://pages.nist.gov/CAD-PMI-Testing/graphical-pmi-viewer.html
- NIST CAD PMI 测试资源：https://pages.nist.gov/CAD-PMI-Testing/
- PaddleOCR 官方 OCR 使用文档：https://www.paddleocr.ai/latest/en/version3.x/pipeline_usage/OCR.html
- PaddleOCR 官方文字识别模块：https://www.paddleocr.ai/main/en/version3.x/module_usage/text_recognition.html
- OpenCV 官方文档：https://docs.opencv.org/

当前尚未获取实际 CATPart/STP 标注数据、现有解析及渲染源码、具体 OCCT/第三方解析器版本、厂内标准配置与 OCR 可用运行环境。因此本文确定的是建议技术路线、数据契约和 AI 实施验收要求；没有实际运行项目、验证识别率或保证所有图形能恢复语义。优先执行 GPMI-01、02，先确认能否直接提取文本或语义，再决定图形识别的必要范围。现阶段建议不依赖 AP242，不要求用户升级 CATIA，并保持现有已实现功能稳定。
