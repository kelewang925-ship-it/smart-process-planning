# 基于 CATIA Automation 的原生 PMI 图形采集技术设计方案
> CAD-EXT-03 | V1.0 | 2026-12-09 | 待实机验证。配套 CAD-EXT-01/02/04/05。
> 目标环境：用户本机 CATIA V5R20 Windows 会话；Linux 服务器不安装 CATIA。本方案不能承诺原生 PMI 可单独隐藏、定位或捕获，须先探测。

## 1. 背景与实测依据
S3 报告：A092-0003 单样件 40 条 FTA 标注（17 尺寸、10 粗糙度、7 形位公差、1 基准、2 基准框、3 文本）。尺寸公称值可读，上下限只有 4/17 成功调用；其余 13 条不能仅凭调用失败断言未注公差；粗糙度参数名/单位与具体 PMI 目标面仍未完整取得。37 条仅有候选，自动确认 0 条。S3 证明形心、平面方向、回转面轴线经正确 SAFEARRAY 调用可获取，说明不能只用一个失败的 COM 调用宣布整个版本不支持。
S2/S3 的默认 ExportData("stp") 实测为 AP203、无 PMI，厂内也无 AP242 导出选项；但其他已导出 AP203 ed2/AP214 文件可能包含图形标注。按文件实际实体与能力判定，不按扩展名/协议名一概而论。
COM 数值与图形证据互补：原始可见的 Ø/R、上下偏差、GD&T 框格、修饰符、基准顺序、粗糙度等有机会通过图像提取；不能从看不到的标注恢复语义，不得由 OCR 推断无依据的目标面。

## 2. 设计边界
首版只读工作副本、当前用户显式授权、单件 CATPart。禁止修改原件、保存视图到原件、强制关闭用户文档、未经允许改变用户正在编辑的模型、安装 CATIA 插件或升级版本。截图仅限本次解析的 CATIA 工作副本文档视图，不抓取整个屏幕、其他窗口、账号凭据或其他零件。原生图形采集可选，失败不导致原生数据丢失；不默认要求用户逐条手工截图。
CATIA 采集在本地 Agent；图像预处理、OCR 与语义融合在 Linux。图形产物是证据，非权威制造事实。复用既有 STA worker，必须与 parse/geometry 串行，不并发调用同一 COM 会话。

## 3. 技术探测路线（G0，先验证再开发）
候选接口必须针对 R20 本机类型库、CATIA Automation 帮助、pycatia、裸 COM、VBA/CATScript 分别测试。以下是探测方向而非已验证 API：
| 编号 | 探测对象 | 预期证据/边界 |
|---|---|---|
| G0-01 | PartDocument、AnnotationSets、Annotations | 标注集、真实 nativeKey/名称、类型、可枚举性，重复名/序号身份处理 |
| G0-02 | Annotation、AnnotationSet、视图/捕获对象及其成员 | 能否得到标注视图、显示状态、原始图形或位置；不可假定属性名称可用 |
| G0-03 | Selection、VisProperties、对象 Show/NoShow 等适用接口 | 在工作副本验证逐标注/逐视图隔离显示；是否可逆、是否真正影响 FTA |
| G0-04 | ActiveWindow、ActiveViewer、Viewer.CaptureToFile | 能否输出当前 CATIA 视图；图像格式、路径编码、分辨率、前台/遮挡/缩放影响 |
| G0-05 | Viewer3D、Viewpoint3D 及适用相机/缩放接口 | 正视标注平面、正交投影、相机状态记录与恢复 |
| G0-06 | 保存/恢复视图及选择状态 | 用户其他文档不变；只关闭 Agent 打开的副本 |
| G0-07 | 逐条截图与 nativeKey 对应 | 40 条标注可见性、遮挡、重复、背景、是否能独立截图；不能仅按顺序配对 |
| G0-08 | 同一文件二次采集、不同标注集、无标注件 | 稳定性与退化路径 |
每条 probe 记录 CATIA release、接口所属对象、实际参数、HRESULT/异常、原始返回、截图摘要、用户会话状态、输入源 hash。区分 NOT_TESTED、METHOD_NOT_FOUND、CALL_ERROR、LICENSE_BLOCKED、AVAILABLE、PARTIAL、UNAVAILABLE。对于 SAFEARRAY 先核对输出参数与宽度，必要时用强类型 VBA 数组，不重复 S2 的假限制结论。
Viewer.CaptureToFile 是已公开的 Automation 接口方向，常见签名为 CaptureToFile(format, fileName)，具体枚举与 R20 适配以实测为准。不可假设 CaptureToFile 能直接导出单条 FTA 或包含标注的矢量 PDF。文档：https://pycatia.readthedocs.io/ （in_interfaces.viewer）；CATIA V5 Automation CAA help 以本机版本为准。

## 4. 分级采集策略
| 级别 | 方法 | 证据强度 |
|---|---|---|
| G1 原生标注图形/独立捕获 | 若接口可取得图形或可靠隔离单条标注，则捕获并绑定真实 nativeKey | 最高；仍须验证内容及关联 |
| G2 单标注受控可见性截图 | 仅在已证明能可靠切换 FTA 显示时使用；截图前后核对可见集合、视角、原图 | 较强，不因顺序相同就确认 |
| G3 标注视图/多视角截图 | 若不能独立显示，按已知视图捕获；服务端检测候选区域 | 中等；可能多条标注，绑定待核 |
| G4 用户手动辅助 | 用户在工作副本选择对应标注或批准截图/上传已有图纸 | 记录人为操作与目标，不视为自动关联 |
| G5 不可获取 | 保留 COM 原始字段与原因 | UNAVAILABLE/PARTIAL，不造图、不阻断已有合法几何 |
视图截图不等于真实原生图形矢量。必须标 presentationKind=NATIVE_VECTOR（仅有证据时）、NATIVE_VIEW_CAPTURE、USER_PROVIDED_IMAGE 或 RECONSTRUCTED_GRAPHIC；后者由已确认语义绘制，不得作为独立 OCR 证据反馈到同一语义，避免自证循环。

## 5. 实现结构与执行流程
建议在 services/catia-parser/app/extractors/pmi_graphics.py 实现固定接口，app/probes/ 或现有 probe 目录新增专项 probe，handlers 注册白名单 PMI_GRAPHICS 能力；cad-local-agent 负责授权、文件传输。Linux 只消费图形 manifest 与图片，不依赖 win32com。
1. 验证 source SHA256、CATIA 文档范围、用户授权，复制已保存原件；打开工作副本。
2. 复用 native-model.json 或同次采集的真实标注列表；scopeKey 由源与版本确定，检测重复 nativeKey，不用 N-001 跨作业绑定。
3. 记录当前工作副本显示状态与支持能力；选择可用级别，生成 captureId、viewId、annotationNativeKeys。
4. 尝试正视投影、无透视或尽量减少透视、白底高对比、适当缩放；捕获图形。不得为了隐藏零件而错误隐藏标注；每种参数需实测。
5. 保存原始图像（优先无损格式，若 CATIA 仅支持特定格式保留原件再转换 PNG），记录分辨率、色彩、视角、显示集合、截图来源、原始文件 byte SHA256。不得插入 OCR 生成的文字。
6. 由 Linux 生成裁剪图、旋转校正图、去背景版本等派生件，保留变换矩阵与原始图引用；原图只读。
7. 在 finally 中恢复工作副本状态、释放对象，只关闭自开文档；异常记录，用户 CATIA 卡住时请求用户处理，禁止擅杀进程。
8. 上传 manifest 与产物、按 CAD-EXT-02 检验文件与源、任务版本。

## 6. 数据契约（示例）
```json
{
  "schemaVersion":"catia-pmi-graphics/v1",
  "sourceSha256":"<64hex>","jobId":"JOB-1","scopeKey":"<scope>",
  "engine":{"name":"CATIA_COM","release":"20","captureVersion":"<pinned>"},
  "capability":{"singleAnnotation":"NOT_TESTED","viewCapture":"NOT_TESTED"},
  "captures":[{
    "captureId":"CAP-001","viewId":"VIEW-1",
    "presentationKind":"NATIVE_VIEW_CAPTURE",
    "annotationNativeKeys":["标注集.1/尺寸.3"],
    "associationStatus":"CANDIDATE",
    "associationEvidence":[{"method":"VIEW_VISIBILITY","detail":"待核"}],
    "asset":{"artifactId":"IMG-001","sha256":"<64hex>","width":1600,"height":1200},
    "camera":{"projection":null,"matrix":null},
    "quality":{"occlusion":"UNKNOWN","legibility":"UNKNOWN"},
    "issues":[]
  }]
}
```
数值为结构示例。每条标注单独记录 captureStatus（AVAILABLE/PARTIAL/UNAVAILABLE/NOT_TESTED），允许多个 capture 对一条标注、多条标注对应一 capture。不得把图像位置 bbox 或图中引线直接等同 geometryId。关联证据必须有可验证的原生标注身份、标注平面/视图变换、几何指向或人工选择；否则保持候选。单图内多个标注不得在缺乏证据时强制一一匹配。

## 7. 与 S3/S4 及 OCR 接口
原生 geometry/context/mapping 仍负责几何身份，图形采集仅为语义证据补充。Linux 图形服务接受 artifactId、scopeKey、nativeKey、ROI/transform，回传 OCR token 与字段候选（CAD-EXT-04）；融合层按 CAD-EXT-05 处理。若 AP203 ed2/AP214 图形 PMI 可独立渲染，走 STEP_GRAPHIC 来源，不重复从 CATIA 截图生成独立证据权重。
任务编排允许预览先行、图形可选子任务；对关键字段仍未知的制造要求保持待核，不能因图形任务失败就自动确认。新图形结果改变已审核数据时创建新审核版本/候选差异，不能静默覆盖。

## 8. 测试计划与通过标准
- G0 探测至少包含 17 尺寸、10 粗糙度、7 GD&T 及基准、文本实际样件；报告接口可用性与失败原因，不把无实机结果算通过。
- 对可显示标注记录 capture 成功/失败/遮挡数，统计原生标注到截图的人工核验正确率和未关联数；不得要求 40 条全能捕获作为单一门槛。
- 测试重复名称、同视图多标注、无 PMI、不同分辨率、旋转、遮挡、中文、斜视、不可用许可、取消和断网。
- 原始 CATPart 前后文件 hash 一致、未覆盖原图、其他用户文档不受影响；截图不含其他应用窗口和无关敏感内容。
- 每张派生图可追溯原图及转换；截图与 nativeKey/geometryId 的关联不确定时为候选；无伪造自动确认。
- 采集用时、图像大小、CPU/内存、交互影响实测，配置每作业最大图数和大小；超限保留已有结果并标部分完成。
交付 G0 探测报告、真实截图/manifest（厂内受控保存，禁止推送真实数据）、可复现命令、代码、单测、Agent 与 Linux E2E、失败降级报告。S4 基础链路验收前可隔离做 G0，不得抢占现有重构。
