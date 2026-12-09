# 基于 eDOCr2 的工程符号识别与图形化 PMI 语义重建技术方案
> CAD-EXT-04 | V1.0 | 2026-12-09 | 待 POC 与实际样件验收
> 依赖 CAD-EXT-03（原生图形）、CAD-EXT-05（语义融合）；不替换现有 OCR，初始以对照引擎接入。

## 1. 当前问题与技术选型
S3 实机证明 CATIA R20 的原生 PMI 部分字段不可读/不确定，STEP 默认 AP203 无 PMI；但历史文件存在 AP203 ed2/AP214 图形标注、系统查看器可展示部分 PMI。普通 OCR 对机械图符、框格、上下偏差排版识别不足；不能把不存在的标注从纯几何文件恢复出来。
eDOCr2（https://github.com/javvi51/edocr2）是面向机械/生产工程图分割与 OCR 的开源项目，代码 MIT；仓库有 test_drawing.py、test_all.py、test_train.py、test_llm.py，预训练识别器从 Releases 获取，训练示例含 GD&T 字符与修饰符、尺寸字符集。安装指南使用 Python 3.11、TensorFlow、Tesseract 等，独立环境验证 CPU 与可选 GPU；不保证所有字符、粗糙度、中文或厂内字体覆盖，不保证预训练权重许可与代码相同，须核查权重/字体/数据集/依赖授权并记录。
参考：https://github.com/javvi51/edocr2/blob/main/docs/install.md；https://github.com/javvi51/edocr2/blob/main/docs/examples.md；https://github.com/javvi51/edocr2/blob/main/test_train.py。现有识别链路先读源码核实（step_pmi.py、pmiRecognition.js、cadHelper、现有 OCR 模型与接口），不得假设当前引擎已支持全部符号。

## 2. 范围与总体架构
```mermaid
flowchart LR
  A[STEP 原始图形 PMI] --> R[标注平面投影与 ROI]
  B[CATIA 工作副本截图] --> R
  C[可选经批准 PDF/二维图纸] --> R
  R --> O[eDOCr2 专项 OCR]
  R --> E[现有 OCR/矢量字形规则]
  O --> S[字符与框格解析]
  E --> S
  S --> F[多源字段候选与冲突检测]
  F --> U[工艺员审核]
```
有可靠语义实体时优先原生语义，OCR 作为独立图形证据；只含图形时生成候选；无图形且无语义时输出 SOURCE_ABSENT。PDF 方向仅提供可选适配契约，不将 MBD 重建工具整个项目合并进智能工艺系统。

## 3. STEP 图形化 PMI 提取与正视投影
1. 读取实际 FILE_SCHEMA、PMI 语义实体、图形实体、关联关系、单位、placement。沿用 OCCT XDE/现有 STEP 解析器，不依赖 AP242；需对 AP203、AP203 ed2、AP214、AP242 分别检测实际内容。图形与语义缺失分别记录。
2. 优先提取每条标注的图形表示（线段、曲线、文字轮廓或 tessellated strokes 等实际可用内容），保留 STEP entity ID、原生标注 ID、表示关联、原始 placement/视图、几何引用。图形实体不保证都能确定目标面。
3. 有标注平面时使用原始坐标系做二维正视投影：以平面原点 O、正交单位基 U/V，计算 x=(P−O)·U、y=(P−O)·V，保留坐标变换、单位和手性；验证共面性及视图方向。无可靠平面时以图形拟合提出候选平面、记录不确定性；不把拟合结果冒充原始 placement。不可投影的非平面图形进入人工审核。
4. 每条/每组标注独立栅格化，保留原矢量及引线、框格层次；可使用本地 SVG/PNG 渲染器、适当线宽与留白。初始分辨率 1024/2048 两档作为 POC 比较，不硬编码为正确 DPI；原图无损。不得截图整个 Web 视窗作为优先路径，避免透视、背景与标注重叠。
5. CATIA 图形使用 CAD-EXT-03 原图与 manifest；对整视图先检测 ROI，再将 ROI 映射回原图，区分已知 nativeKey 和候选绑定。二维 PDF 若含矢量文本/线条优先解析矢量，OCR 只补图符/扫描内容。
6. 每条 ROI 保留 source artifact hash、原始 bbox、旋转、变换链、派生图片 hash、质量指标（分辨率、遮挡、对比度、是否裁切）。裁剪必须避免丢失正负号、直径符号、基准格和上下偏差；低质标候选或拒识。

## 4. eDOCr2 适配器与离线环境
建议 services/pmi-ocr/：app/adapters/edocr2.py、existing.py、preprocess.py、layout.py、symbol_parser.py、schemas.py、service.py、tests/、models/manifest.json（不提交权重及真实零件）。调用方法从已锁定版本的 test_drawing.py、项目实际 package 源码确认；禁止编造 Python API。先运行项目自带示例与预训练模型，再实现最小适配器。可按框格/尺寸/文本分别送入识别器，若上游只支持整图，先验证如何构造单 ROI 输入而非直接复用假接口。
建议独立 Python 3.11 venv/container，锁定 TensorFlow/NumPy/OpenCV 等相容依赖、Tesseract language pack、字体与权重 hash；CPU 基线先测，GPU 可选，不能假定 Linux GPU 可用。与当前 .venv-cad（OCP/CadQuery）隔离。离线准备 wheelhouse、模型权重、SBOM/LICENSE/NOTICE，内部镜像，生产禁止自动拉取 GitHub/Hugging Face 或公网模型。上游 test_llm.py 有外部 LLM 示例，厂内运行禁用外部 API；如使用现有厂内 AI，按内部授权与最小字段输入。不要把源图、零件、token、实际数据推送公共仓库。

## 5. 识别与结构化规则
| 类型 | 拟识别字段 | 门禁 |
|---|---|---|
| 尺寸 | Ø/R、长度/角度、公称、上下偏差、绝对极限、单位、数量 | 保留上下行空间关系；0 非 null；符号缺失不默认长度或 mm |
| GD&T | 特征符号、直径公差带、数值、材料条件、分隔格、基准及顺序、复合框 | 按格读取，基准有序；低质框格不补字；不得用数值接近确认 |
| 粗糙度 | 符号、Ra/Rz 等参数、值、单位、加工要求 | 预训练覆盖未知，专项训练验证；参数不可读不默认为 Ra |
| 基准 | 代号、目标、引用框 | 代号识别与目标面关联分离 |
| 文本 | 材料、热处理、表面处理、检验、技术说明 | 中文/混合字符专门测试；不将 OCR 牌号自动作为材料事实 |
符号训练使用项目真实支持的 alphabet/font 及经授权合成数据扩充（Ø/⌀、±、小数、GD&T 修饰符、厂内粗糙度符号）；OCR 字形相似不能只按置信度替换，如 O/0、l/1、−/缺失、R/直径、基准字母。保留原始 Unicode 字符，规范化映射版本可审计；不改变原图。
多行上下偏差依赖二维位置及符号：如上 +0.025、下 0 与单值公差不同。解析失败保留原 tokens/bbox，字段 UNKNOWN/UNREADABLE；公差类型不可通过大小比例确定。单位可从已确认标注/图纸单位规则获得，参数单位仅推断；角度不能沿用长度单位。AI 只能输出 schema 约束的候选与证据位置，不能生成原图没有的值。几何数值吻合只能支持候选，不能独立确认尺寸类别或标注归属。

## 6. 输入输出契约（设计示例）
请求包含 jobId/attemptId/scopeKey、sourceSha256、graphicArtifactId/sha256、ROI、projectionTransform、nativeKey/stepAnnotationId（可空）、expectedKind（仅提示）、模型版本。读取文件仅凭受权 artifactId，禁止任意路径或 URL。
```json
{
  "schemaVersion":"pmi-ocr-result/v1",
  "jobId":"JOB-1","scopeKey":"<scope>","graphicSha256":"<64hex>",
  "engine":{"name":"eDOCr2","version":"<locked>","weightsSha256":"<64hex>"},
  "recognitionStatus":"PARTIAL",
  "regions":[{
    "regionId":"ROI-01","bbox":[12,20,140,75],
    "sourceAnnotationKey":null,"associationStatus":"CANDIDATE",
    "rawText":"⌀40 +0.025 0",
    "tokens":[{"text":"⌀","bbox":[12,20,22,40],"confidence":null}],
    "fieldCandidates":[
      {"field":"dimensionType","value":"DIAMETER","status":"INFERRED_FROM_GRAPHIC","tokenRefs":[0]}
    ],
    "issues":["UPPER_LOWER_LAYOUT_NEEDS_REVIEW"]
  }]
}
```
示例仅说明结构，不是识别结果。置信度仅填写真实模型返回并注明口径；没有则 null，不凭空生成百分比。原始模型输出、错误、处理版本和派生图 hash 归档。与既有 OCR 同源图像的输出不算独立物理证据，不能投票自动确认。OCR 本身不输出已确认 geometryIds，仅保留输入来源及候选位置；已有可靠 STEP geometry 引用经校验可继承到证据对象。

## 7. POC 与评估方案
P0：本地 CPU 运行 upstream test_drawing.py/test_all.py，记录版本、模型校验、输出与耗时；P1：单条标注 ROI 测试，覆盖工程符号；P2：STEP 原生图形隔离/投影与 CATIA 截图输入；P3：与现有 OCR 对照、规则解析、候选融合；P4：内网 Linux 服务化、超时/重试/回归。
数据集：A092-0003 的 40 条标注逐条人工核对（由工艺员提供可见原图真值）；历史有图形 PMI 的 AP203 ed2/AP214、无 PMI AP203、公开 NIST PMI 样件、合成特殊符号与困难样例。真实样件不足标 BLOCKED，合成样件仅规则/识别测试，不称生产准确率。训练/验证/测试按零件分开，避免同一零件不同截图泄漏；记录标注审核人、原始证据、标准版本。
指标：字符 CER、符号分类精确率/召回率、尺寸字段 exact match、上下限成对正确率、完整 GD&T 框格精确匹配、基准顺序正确率、粗糙度参数/数值正确率、ROI 检出率、标注身份关联正确率、拒识/覆盖率、错误自动确认数量、CPU p50/p95 与峰值内存。按类别与协议分层；分母包括不可读/拒识，单独报告可读样本准确率。不能以字符识别率代替制造语义正确率。
发布门禁：候选不自动确认；缺 PMI 文件不输出伪造标注；零、负偏差、基准顺序、单位及冲突不被覆盖；同一原图可复查；在人工真值测试集中错误自动确认为 0（不是通用正确性保证）。生产自动采信阈值由工艺负责人基于真值及风险批准，未达要求只在 shadow/人工审核中显示。保留当前 OCR 路径与 feature flag 回滚。
交付 POC 报告、依赖锁、服务契约、测试集索引（不含未经批准厂内数据）、字段级错误清单、耗时、单元/E2E 及降级结果。不得宣称项目已在 Linux 厂内生产部署。
