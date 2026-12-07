# CATIA 原生解析引擎升级总报告（P0 → 阶段七）

> 编制日期：2026-12-07
> 范围：从右侧对话定下的 P0 能力清单与八阶段路线，到本次实际落地的最后一个节点（阶段七），逐项对照「设计说要什么 — 实际做了什么 — 还差什么」。
> 依据：右侧设计对话原文（`.workbuddy/tmp/dump.md`，约 7 万字符）、阶段一～七分报告、`services/catia-parser` 源码、前端改动、实测产物 `native-model.json` / `unified-manufacturing-package.json`。

---

## 一、一页摘要

**做了什么**：把「CATPart → 转 STEP → OCCT 解析」的单链路，升级成 **CATIA 原生 COM 解析 + OCCT 几何解析的双引擎**，并打通到前端上传链路。CATIA 补齐设计语义（特征树、参数、PMI、材料），OCCT 继续负责几何拓扑与三维显示，两者在统一零件制造数据包中按「来源可追溯、冲突不自动改值」的规则融合。

**关键数字**（A092-0003 活塞杆，CATIA V5R20 实测）：

| 指标 | 数值 |
|---|---|
| 原生 PMI 标注 | 40 条（23 语义 + 17 非语义），与 CATIA 插件基准确认差异 0 条 |
| 原生设计特征 | 26 个 Shape、318 参数、2 草图、71 约束、29 尺寸 |
| 标注几何引用 | 61 条（塌缩成 5 个 label，只到特征级） |
| 面级唯一绑定率 | 10/40 = 25%（尺寸类 10/17 = 58.8%） |
| 融合包 | 12 模块、213 面映射 213/213 校验通过、9 项交叉验证 0 冲突、37 项 unresolved |
| 加工特征识别 | 210 个特征不变（提示只提供候选与证据，不自动改归属） |
| 新增服务代码 | 约 4 700 行（Python）+ 1 100 行（验收脚本） |
| 前端新增 | 319 行 + CAD 链路改动 95 行 |

**一句话结论**：P0 清单里的九项已全部落地并可验证；设计里画出来的东西**大部分做了，但有三块明确没做**——解析引擎管理页面、内网部署与节点管理、工序模型生成（阶段八）。另外有 6 项受 V5R20 接口本身限制，只能等升版本或人工确认。

---

## 二、为什么要升级（右侧对话的判断）

### 2.1 原链路的结构性问题

原方案 CATPart 一律先转 STEP 再交给 OCCT，这在文件兼容性上没问题，但把「设计意图」丢在了转换环节：

- 原始建模特征树可能丢失；
- 原始设计参数、公式、约束关系可能丢失；
- PMI 制造语义受 STEP 导出协议与配置限制；
- 部分形位公差、粗糙度、基准会退化成图形标注；
- 原本存在于 CATIA 的信息需要靠几何反推；
- 标注与面的关联在转换中丢失。

右侧对话的原话是：**"这些问题并不是单纯优化 OCCT 解析算法就能够全部解决的。"** 本次实测进一步证实——V5R20 的 STEP 导出选项里根本没有 AP242，只能导 AP203，纯几何、无语义。所以「CATPart → AP242 → 保留 PMI」这条路在现工位上是走不通的，PMI 只能走原生 COM 通道。

### 2.2 定下的设计原则

> **不替换 OCCT，而是让 CATIA 原生解析与 OCCT 几何解析相互补充。**

对应的架构：CATPart 走 CATIA COM 拿原生设计信息并顺手导一份 STEP；STEP 直接走 OCCT；两路在「多源解析数据融合层」合并，再进可配置加工特征识别引擎，最后进统一零件制造数据包与工艺推理。

这条原则直接决定了本次实现的两个取舍：
1. 原生通道定位是**叠加语义**，不是替代转换——几何这一层绕不开 STEP，因为 OCCT/CadQuery 读不了 CATPart 二进制；
2. 现有三维查看器、几何特征识别、加工特征库、PMI 解析、工艺推理模块**一行都没推翻**。

---

## 三、设计蓝图与落地对照

### 3.1 八阶段路线

| 阶段 | 方案要求 | 落地状态 | 分报告 |
|---|---|---|---|
| 一 | CATIA COM 能力验证，生成能力检测报告 | ✅ 完成 | `CATIA原生解析能力探测报告.md` |
| 二 | 建立独立 CATIA 解析服务（打开、任务管理、关闭、异常恢复、接口封装） | ✅ 完成 | `CATIA解析服务阶段二报告.md` |
| 三 | 原生设计数据解析（特征树、参数、尺寸、草图、材料、几何引用） | ✅ 完成 | `CATIA原生设计数据解析阶段三报告.md` |
| 四 | 原生 PMI 制造语义解析（尺寸公差、形位公差、基准、粗糙度、几何关联） | ✅ 完成 | `CATIA原生PMI制造语义解析阶段四报告.md` |
| 五 | CATIA 与 OCCT 数据融合（几何映射、来源管理、冲突处理、交叉验证） | ✅ 完成 | `CATIA与OCCT数据融合阶段五报告.md`、`CATIA面级配对原型报告.md` |
| 六 | 升级加工特征识别引擎（可配置算法同时用两路输入） | ✅ 完成 | `CATIA原生特征与OCCT融合识别阶段六报告.md` |
| 七 | 内网部署与稳定性测试（节点管理、多任务排队、降级、异常恢复、权限） | 🟡 **只做了稳定性测试**（用户明确要求不做部署） | `CATIA解析服务稳定性测试阶段七报告.md` |
| 八 | 高级工艺模型生成（毛坯、工序模型、材料去除、工序图） | ⬜ 未开始 | — |
| 追加 | CATPart 上传链路打通原生服务（设计稿未列，实施中暴露的必要项） | ✅ 完成 | `CATPart上传链路打通原生服务报告.md` |
| 追加 | PMI 页面可见性修复（原生 PMI 进审核页契约） | ✅ 完成 | 同上（含"补充一/二"两节） |

### 3.2 P0 / P1 / P2 能力清单 vs 实测

右侧对话按 COM 接口能力列了优先级，本次逐项实测（R20，A092-0003）：

| 解析内容 | COM 接口 | 优先级 | 实况 |
|---|---|---|---|
| 零件基本信息 | PartDocument / Part | P0 | ✅ 已落地 |
| 零件建模特征树 | Bodies / Shapes | P0 | ✅ 26 Shapes 全量，含类别推断 |
| 设计参数 | Parameters | P0 | ✅ 318 条（含 ValueAsString 兜底） |
| PMI 标注集合 | AnnotationSets | P0 | ✅ 40 条 |
| 形位公差 | SemanticGDT / ToleranceZone | P0 | ✅ 7 条（真实入口是 `tolerance_zone()`，不是 `semantic_gdt()`） |
| 基准及基准体系 | DatumSimple / ReferenceFrame | P0 | ✅ 基准 A + 2 个基准系（基准字母须走裸 COM `Label`） |
| 标注关联几何 | UserSurfaces / Reference | P0 | ⚠️ 只到**特征级**（61 条引用塌缩成 5 个 label） |
| 尺寸与尺寸公差 | Parameters / FTA | P0 | ✅ 17 条，4 条带上下偏差 |
| 表面粗糙度 | Roughness | P0 | ⚠️ 10 条有值，**参数名 Ra/Rz 未开放** |
| 几何测量 | SPAWorkbench / Measurable | P1 | ❌ R20 不可用（pycatia 包装拿不到裸 workbench） |
| 材料信息 | MaterialManager | P1 | 🟡 接口挂不上任何对象；**真实牌号藏在字符串参数里**，已按字符串解析落地 |
| 草图及约束 | Sketches / Constraints | P1 | ✅ 2 草图 / 74 几何 / 71 约束 / 29 尺寸 |
| 设计公式 | Relations | P2 | ❌ 未做 |
| 三维模型截图 | Viewer | P2 | ❌ 未做 |
| 模型创建与修改 | ShapeFactory | P2 | ❌ 未做（属阶段八） |
| 工序模型生成 | ShapeFactory 等 | P2 | ❌ 未做（阶段八） |

### 3.3 设计建议的目录 vs 实际目录

设计稿第四章给了一份"建议结构，并非仓库实际目录"。实际落地对照：

| 设计建议 | 实际实现 | 说明 |
|---|---|---|
| `api/` | `app/api/app.py` + `app/api/routes.py` | 一致 |
| `core/com_manager.py` | 同名 | 一致 |
| `core/session_manager.py` | 同名（289 行） | 一致，另加 STA 单线程约束 |
| `core/task_manager.py` | 同名（406 行） | 一致，含队列/超时/重试/恢复 |
| `core/capability.py`、`core/vba.py`、`core/errors.py` | 新增 | 设计外：能力矩阵探针、VBA 桥、错误码体系 |
| `extractors/part_extractor.py` | 合并入 `design_data.py` | part/parameter/sketch/material 合并，避免碎片化 |
| `extractors/feature_extractor.py` | `extractors/features.py`（79 行） | 一致 |
| `extractors/pmi_extractor.py` | `extractors/pmi.py`（283 行） | 一致 |
| `extractors/datum_extractor.py` | 合并入 `pmi.py` | 基准与标注同一批 COM 调用，拆开反而重复 |
| `extractors/geometry_extractor.py` | 合并入 `design_data.py` + `fusion/step_faces.py` | 原生侧只有字符串引用，几何签名在融合层算 |
| `extractors/material_extractor.py` | 合并入 `design_data.py` | 见上（材料藏在字符串参数） |
| `extractors/manufacturing_semantics.py` | 新增（357 行） | 设计外：阶段四的语义层，方案里没单列但必需 |
| `exporters/step_exporter.py` | 内联为 `handlers._export_step` | 只有一次 `ExportData` 调用，不单独建模块 |
| `exporters/image_exporter.py` | 未做 | P2 |
| `fusion/`（设计在"数据融合"一行，未给目录） | `fusion/step_faces.py`、`fusion/matcher.py`、`fusion/unified_package.py` | 设计外细化 |
| `recognition/` | `recognition/native_hints.py`、`recognition/adapter.py` | 设计外：阶段六的提示构建与注入适配 |
| `schemas/` | `schemas/jobs.py` | 一致 |
| `main.py` / `parser.py` / `probe.py` | 同名 | 一致，CLI 子命令 `probe/parse/semantics/match/fuse/recognize` |

**结论**：目录骨架与设计一致，按"同一批 COM 调用不拆文件"的原则合并了 4 个 extractor，额外新增 4 个设计外模块（capability、vba、errors、manufacturing_semantics、fusion、recognition）。

---

## 四、逐阶段实现记录

### 阶段一：COM 能力探测

**做法**：先写探针再写解析器，产出 26 项能力矩阵，拿 CATIA 侧插件（`plugin_version 1.1.3`）的原生产物做基准逐条比对。

**实测**：40 条标注一一对应；可对上的 30 条中数值、上下偏差、关联特征**差异 0 条**。这条结论很关键——它证明原生读取不是"读了个空壳"。

**踩过的坑（改代码前必读）**：
1. VBA 数组必须 `Dim arr() As Variant`，否则 `GetSurfaces` 不报错但全是 `Empty`，极易把可用能力误判成不可用；
2. `For i = 0 To n - 1` 会让内存宏编译失败，且报错指向函数名而非语法，必须先算 `m = n - 1`；
3. pycatia 没有 `Annotation.semantic_gdt()`，形位公差入口是 `tolerance_zone()`；
4. `ReferenceFrame.AllDatumsSimple` 里是裸 `CATIADatumSimple`，被包装成 `Annotation` 后 `type`/`datum_simple()` 全失败，基准字母只能读裸 COM `Label`；
5. `GetSurfaces` 返回字符串不是 COM 对象。

**边界**：几何这一层绕不开 STEP；面级绑定在 R20 上做不完整；FTA 是独立模块，换工位需重新 probe。

### 阶段二：独立解析服务

**进程与线程模型**：CATIA 是 STA COM 对象，所有调用必须在创建它的线程串行执行 → **单 worker 线程，并发恒为 1**。这不是性能妥协，是硬约束。

**五项能力**：
1. 文件打开只开工作副本（`source.CATPart`），原始件 sha256 + mtime 收尾校验；
2. 任务管理：状态机 + 队列 + 超时 + 重试（`max_queue=6`，可配）；
3. 文档关闭只关自己开的（按 `Documents.Open` 后计数增量判断，不碰用户已打开的文档）；
4. 异常恢复：重连优先，仅服务自建实例且 `allow_restart` 时才退出拉起；
5. HTTP 封装：`POST /v1/jobs`、`GET /v1/jobs`、`GET /v1/jobs/{id}`、`POST /v1/jobs/{id}/cancel`、`GET /v1/jobs/{id}/artifacts/{name}`、`GET /v1/health`、`GET /v1/capabilities`。

**验收**：`smoke_service.py` 13/13、`smoke_failure.py` 5/5。计数器 `submitted=6, succeeded=5, failed=0, timedOut=0, cancelled=1`。

**坑**：`JobView.source` 若写成 `str` 会让 session 任务 500；探测任务必须先 `ensure()` 再读 `health()`；partial result 判定必须放在超时判定**之后**。

**边界**：只支持 CATPart（CATProduct 返回 `NOT_PART_DOCUMENT`）；超时只能标记不能硬中断 COM；无 HTTP 文件上传（提交本地绝对路径）；无节点调度与权限。

### 阶段三：原生设计数据

**实测**：`issues=0`，318 参数 / 2 草图 / 74 几何 / 71 约束 / 29 尺寸 / 26 形状。

**最有价值的发现**：`MaterialManager` 挂不到 Part/Document/Product 任何一处，**真正的牌号与工艺要求藏在字符串参数里**——`Steel / 1Cr11Ni2W2MoV`、`HRC35~44`、镀铬+钝化、磁力探伤，全部来自注释文本参数。

**坑**：`Parameter.Value` 对枚举型返回 null 但 `ValueAsString()` 有值；单位后缀正则不能用"剔除数字"的笨办法（`360deg` 会被截成 `dg`）；`UserSurfaces.Item(i)` 在 R20 抛"方法 Item 失败"（只能读 count，不许伪造空数组）；Shape 无 `Type`，只能从名称前缀推断。

**边界**：设计特征 ≠ 加工特征（26 个 Shape 里 22 个是倒角/倒圆角，只是设计历史）；材料牌号未做自然语言结构化；草图尺寸与 PMI 尺寸有重叠但不一一对应，统一包里分列由 `dataConflicts` 处理。

### 阶段四：原生 PMI 制造语义

**为什么要单独加语义层**：COM 读出来的是"对象和字段"，工艺推理要的是"这是什么要求、值多少、作用在哪个面"。语义层负责类型映射、公差规范化、面级配对合并，并显式标出不可知边界。

**落地**：`manufacturing_semantics.py`（357 行）+ 服务摘要 + `semantics` 子命令。产物 `semantic-model.json`。

**验收 17/17**，且专门检查"不伪造"：
- 未标注偏差的尺寸 `toleranceGrade` 必须为 null；
- 粗糙度 `parameter` 必须为 `UNSPECIFIED`；
- 歧义标注的 `geometryFaces` 必须为空；
- 形位公差不得继承参考框架的基准。

**边界**：面级唯一率 25%；粗糙度参数名未开放；图形化 PMI 折线仍不可读；本样件形位公差原始就没给基准（不是接口失败）。

### 阶段五：CATIA × OCCT 融合

**面 ID 对齐**：两引擎面号不同源，用几何签名（kind + area + 半径/轴线/形心）建映射，213/213 校验通过；不一致进 `unverifiedPairs`，不静默错绑。

**交叉验证**：
- `DIMENSION_VS_DIAMETER`：8 项直径类尺寸 vs OCCT 圆柱直径（±0.05 mm），全部 MATCH；
- `CATIA_SEMANTIC_VS_STEP_GRAPHIC`：CATIA 34 条有值语义 vs STEP 38 条图形标注，判为 COMPLEMENTARY（互补而非重复）；
- 本样件 **0 项真实冲突**。

**unresolvedItems 37 项**：30 条 `AMBIGUOUS_GEOMETRY_MATCH`（R20 只能到特征级）、7 条 `MISSING_DATUM`（原始标注未给基准）。全部如实保留，不猜。

**产物**：`unified-manufacturing-package.json`（约 1.3 MB，12 模块），只给 `--native` 也能降级产出。

**面级配对原型的关键判断**：25% 的总匹配率里，尺寸靠"值"能配上（58.8%），形位公差和粗糙度在同一台机器上配不出来。所以**升 R32 的理由成立，但不是为了尺寸，是为了 GD&T 和粗糙度**。

### 阶段六：加工特征识别引擎升级

**原则**：最小侵入。`GeometryContext` 新增**可选** `native_hints`，只在收到合法 bundle 时向快照追加 `nativeDesignHints`；旧 job 行为完全不变，已发布计划的 snapshot hash 不变。

**四件事**：
1. 可配置规则库 `config/native-feature-hints.json`，覆盖 shaft/groove/chamfer/fillet/hole/pocket/thread/tap/pattern/pad 十类，每类带 `confidence` 与 `requiresGeometryConfirmation`；
2. 提示构建器 `native_hints.py`：只采信显式 `feature`/`nativeFeature` 引用，自由文本提及只记 PMI id 并注明"未采信为面证据"；
3. 引擎输入适配：`analyze.py` 可选读 `native-design-hints.json`，缺失/格式错/schema 不符静默忽略；worker 新增受控 API `ctx.nativeHints()`；
4. `recognize` 子命令 + 审核队列。

**实测**：26 条原生特征全部生成提示，其中 `EVIDENCE_LINKED` 2 条（阵列、回转体）、`PMI_REFERENCED_NO_FACE` 3 条、`CATEGORY_ONLY` 21 条；审核队列 24 条；真实 job 注入后仍是 213 面 / 210 特征，零写入原 job 目录。

**验收 20/20** + `verify_engine_injection.py` 通过。

**边界**：21/26 原生特征没有独立 PMI 引用是**数据事实**不是算法缺陷；`ctx.nativeHints()` 是新 API，旧 worker 不含会导致算法执行失败，发布计划需版本配套。

### 阶段七：稳定性测试（未做部署）

按用户要求**只做稳定性测试**，且**未改动服务实现代码**。

| 层次 | 结果 |
|---|---|
| 离线队列 `smoke_stability.py`（并发/FIFO/队列满/取消/重试/恢复/部分结果/落盘/清理） | 22/22 |
| 在线 HTTP `smoke_stability_http.py --with-parse` | 15/15 |
| 既有异常路径 `smoke_failure.py` | 5/5 |
| 既有服务验收 `smoke_service.py` | 18/18 |

**确认的行为**：并发恒为 1；超时是"标记 + 事后回收"（Python 无法安全中断阻塞中的 COM）；重试与会话恢复分离；失败路径同样关文档并校验原始件。

**明确未覆盖**：进程级看门狗、自动降级切换、服务重启后自动重排队、权限/多节点。

### 追加：CATPart 上传链路打通

设计稿没有这一节，但实施中暴露了断层：前端上传 CATPart 走的是老开关（`CAD_ANALYSIS_CATIA_ENABLED=false`）与 8710 服务**完全隔离**，一上传就 503。

**改造**：
- 服务端 `parse` 兼导 STEP（`ExportData(..., 'stp')` 写在 `handlers._export_step`），失败只记 `STEP_EXPORT_FAILED` 不阻断原生结果；`ALLOWED_ARTIFACTS` 增 `input.step`；
- 前端新增 `nativeCatiaClient.js`（提交 → 500ms 轮询 → 拉 `native-model.json` / `input.step`），`localCadAnalysis.js` 与 `localCadPreview.js` 共用；
- 配置 `CAD_NATIVE_CATIA_URL=http://127.0.0.1:8710`，`vite.config.js` 注入 `nativeCatiaUrl`。

**验收**：`smoke_upload_e2e.mjs` 端到端 **20/20**（真实 CATPart 走 intake → start → 解析 → 页面契约）。

### 追加：PMI 页面可见性修复

用户反馈"连 PMI 都识别不出来"、"上面显示 40 条但列表空的"。查下来是两层，都不在 PMI 解析本身：

1. **导出的 STEP 里没有标注实体**。V5R20 `ExportData(...,'stp')` 默认只写几何，实测 `input.step`（881 KB）里 `ANNOTATION`/`DRAUGHTING`/`GEOMETRIC_TOLERANCE` 计数全为 0；而设计对话里那份 3.6 MB、AP203 Edition 2 的 `.stp` 有 39 条 `ANNOTATION`。所以 `result.pmi.annotations` 必然是 0——协议/导出限制，不是解析故障。
2. **列表渲染只认 STEP 侧**。页头"PMI 40 条"读的是 `recognitionFolder.pmi.length`（原生 40 条），但右侧面板与"STEP PMI"标签页只遍历 `result.pmi.annotations`；原生数据当时只用于"按名称补值"，STEP 为 0 时无人可补 → 显示"未读取到"。

**修复**：新增 `nativeRecognition.js` 把 `native-model.json` 映射成审核页认识的契约（`partNumber/partName/features/pmi/requirements`，`schemaVersion: CATIA_COM_NATIVE`，精度按 12 位有效数字归一，不猜 Ra/Rz、不编上下偏差）；新增 `CatiaAnnotations.jsx` 提供原生标注列表块与完整表格；底部新增「CATIA 制造标注 · 40」标签页。**已完成旧作业重新打开即生效，不需重传**。

实测同一作业：`manufacturingRequirements` 算出 **46 行，来源 100% 为 CATIA**（40 条标注 + 材料/热处理/表面处理/技术注释 6 条）。

---

## 五、写了哪些代码

### 5.1 新增解析服务 `services/catia-parser/`（约 4 700 行 Python）

| 文件 | 行数 | 职责 |
|---|---|---|
| `app/core/com_manager.py` | 112 | COM 连接、CATIA 检测、版本探测 |
| `app/core/session_manager.py` | 289 | 实例/文档生命周期、STA 单线程、受控重启 |
| `app/core/task_manager.py` | 406 | 队列、并发=1、超时标记、重试、恢复、落盘 |
| `app/core/capability.py` | 149 | 26 项能力矩阵探针 |
| `app/core/vba.py` | 206 | VBA 内存宏桥（绕开 pycatia 未封装接口） |
| `app/core/errors.py` | 85 | 错误码体系（`CATIA_SESSION_UNAVAILABLE` 等） |
| `app/extractors/design_data.py` | 396 | 特征树、318 参数、草图/约束、材料字符串解析、几何引用 |
| `app/extractors/pmi.py` | 283 | 40 条标注：尺寸/公差/形位/基准/粗糙度/文本 + `GetSurfaces` |
| `app/extractors/features.py` | 79 | 26 个 Shape 及类别推断 |
| `app/extractors/manufacturing_semantics.py` | 357 | 语义层：类型映射、公差规范化、面配对合并、不可知边界 |
| `app/fusion/step_faces.py` | 161 | 从 STEP 提取面签名 |
| `app/fusion/matcher.py` | 348 | 5 条证据通道打分、候选组、歧义判定 |
| `app/fusion/unified_package.py` | 440 | 12 模块构建、面映射、交叉验证、冲突分级 |
| `app/recognition/native_hints.py` | 235 | 原生特征→加工特征提示构建、证据链校验 |
| `app/recognition/adapter.py` | 44 | 提示包校验/加载/快照注入 |
| `app/parser.py` | 150 | `build_model()` 组装 `native-model.json` |
| `app/handlers.py` | 189 | 任务处理器（parse/probe/session），含 `_export_step` |
| `app/main.py` | 330 | CLI：`probe/parse/semantics/match/fuse/recognize/serve` |
| `app/api/routes.py` | 164 | 7 个 HTTP 接口 + 产物白名单 |
| `app/api/app.py` | 92 | FastAPI 装配、错误处理 |
| `app/config.py` | 69 | 配置（端口、job_dir、并发、超时） |
| `app/probe.py` | 115 | 独立探针 |

### 5.2 验收脚本（1 102 行）

| 文件 | 行数 | 覆盖 |
|---|---|---|
| `tests/smoke_service.py` | 117 | 13/13 会话/parse/PMI/原始件保护/产物下载 |
| `tests/smoke_failure.py` | 84 | 5/5 缺失/超时/超时后关文档/恢复/零残留 |
| `tests/smoke_semantics.py` | 108 | 17/17 语义映射与"不伪造" |
| `tests/smoke_fusion.py` | 115 | 17/17 12 模块/面映射/冲突/降级 |
| `tests/smoke_recognition.py` | 158 | 20/20 规则/注入/Node worker 实跑/主链路 |
| `tests/verify_engine_injection.py` | 72 | 真实 job 工作副本注入验证 |
| `tests/smoke_stability.py` | 203 | 22/22 离线队列 |
| `tests/smoke_stability_http.py` | 148 | 15/15 在线 HTTP |
| `tests/smoke_upload_e2e.mjs` | 97 | 20/20 端到端上传 |
| `tools/eval_probe.py`、`tools/surface_probe.py` | 145 | 探针工具 |

### 5.3 引擎侧改动（`backend/cad-analysis/`）

| 文件 | 改动 |
|---|---|
| `feature_engine.py` | `GeometryContext` 新增可选 `native_hints`，仅在合法 bundle 时追加 `nativeDesignHints` |
| `analyze.py` | 可选读 job 目录 `native-design-hints.json`，缺失/损坏静默忽略 |
| `recognition-worker/worker.mjs` | 新增受控 API `ctx.nativeHints()`，返回冻结 bundle |
| `recognition-worker/geometry-api.json` | 登记 `nativeHints` |
| `test_feature_engine.py` | 19 项通过、1 项跳过（环境） |

### 5.4 前端

| 文件 | 类型 | 说明 |
|---|---|---|
| `src/api/cad/nativeCatiaClient.js` | 新增 42 行 | 提交/轮询/拉产物，产物落 `folder/native/` 再复制到根 |
| `src/api/cad/nativeRecognition.js` | 新增 120 行 | 原生模型 → 审核页契约，12 位有效数字归一 |
| `src/features/cad-analysis/CatiaAnnotations.jsx` | 新增 54 行 | 原生标注列表块 + 完整表格（编号/类型/名称/数值·公差/关联特征/几何关联） |
| `src/api/cad/localCadAnalysis.js` | 改 +47/-18 | `catpartEnabled` 纳入原生客户端；结果挂 `catiaNative`；详情挂 `recognitionFolder` |
| `src/api/cad/localCadPreview.js` | 改 +30/-12 | 接受 CATPart 走原生服务；错误码由错的 `CAD_CONVERSION_FAILED` 改为 `CATIA_NATIVE_FAILED`；超时 120s→360s |
| `src/features/cad-analysis/CadAnalysisPage.jsx` | 改 +42/-14 | 阶段文案改原生语义；CATIA 标注面板与标签页；STEP PMI 标签显示"（CATIA 原生 40 条）" |
| `src/features/tasks/CadPreview.jsx` | 改 +4/-2 | 文案与格式提示 |
| `src/api/localDataPlugin.js`、`vite.config.js`、`.env.example` | 配置 | 注入 `nativeCatiaUrl` |

### 5.5 新增单测

`nativeRecognition.test.js`（2 条）、`CatiaAnnotations.test.js`（3 条）均通过。

### 5.6 文档产出（10 份）

`CATIA原生解析能力探测报告.md`、`CATIA解析服务阶段二报告.md`、`CATIA原生设计数据解析阶段三报告.md`、`CATIA原生PMI制造语义解析阶段四报告.md`、`CATIA与OCCT数据融合阶段五报告.md`、`CATIA面级配对原型报告.md`、`CATIA原生特征与OCCT融合识别阶段六报告.md`、`CATIA解析服务稳定性测试阶段七报告.md`、`CATPart上传链路打通原生服务报告.md`、本报告。

---

## 六、哪些功能没实现

分三类，原因不同，处理方式也不同。

### 6.1 A 类：受 CATIA V5R20 接口限制（等升版本或人工确认）

| # | 未实现项 | 原因 | 影响 | 建议 |
|---|---|---|---|---|
| A1 | 面级唯一绑定（当前 25%） | R20 `GetSurfaces` 只回"零件/几何体/特征名/面"，61 条引用塌缩成 5 个 label；`GetNbrOfGeometricalComponent` 要 R32+，`Part.FindObject` R20 无此方法 | 30 条 PMI 的几何面靠人工确认；PMI→面高亮不完整 | 升 R32 或做"候选面组→点选确认"的工艺员界面 |
| A2 | 粗糙度参数名 Ra/Rz | COM 只给数值 `field(i)`，参数名未开放 | 只能显示"0.8"，不确定是 Ra 还是 Rz | 与图纸交叉校验，或人工指定默认值 |
| A3 | 几何测量（P1） | `doc.GetWorkbench` 不存在；pycatia 拿不到裸 workbench，`create_measurable` 在 R20 不可用 | 无法直接读面积/距离等测量值 | 用 OCCT 侧几何计算替代（已具备） |
| A4 | AP242 导出 | R20 导出选项里没有 AP242，只能 AP203 | STEP 侧永远 0 条语义标注 | 已改为原生通道承载 PMI，不再依赖 |
| A5 | 标注位置 X/Y/Z | `Z` 是 Write Only 属性 | 无法按坐标定位标注 | 不阻塞，用关联几何代替 |
| A6 | CATProduct 装配 | 明确不支持，返回 `NOT_PART_DOCUMENT` | 装配体上传失败 | 需要时按"装配树 + 逐件解析"另做 |

### 6.2 B 类：方案里规划、本期明确没做

| # | 未实现项 | 设计出处 | 原因 | 影响 |
|---|---|---|---|---|
| B1 | **CAD 解析引擎管理页面** | 第七章（含在线状态、CATIA 版本、FTA 能力、并发数、检测连接/配置/日志按钮、默认解析策略） | 未排期 | 引擎状态只能看 `/v1/health`，工艺员无法自助排查；降级策略不可见 |
| B2 | **内网部署**（节点管理、权限、服务化） | 第九章 + 阶段七 | 用户明确要求阶段七不做部署 | CATIA 服务目前只能本机 `serve`，多节点/鉴权/租户隔离全无 |
| B3 | 进程级看门狗（硬中断卡死 COM） | 阶段七原方案 | 会丢用户桌面 CATIA 现场，属运维决策 | CATIA 弹窗时 worker 会卡住，只能靠超时标记 + 人工重启 |
| B4 | 自动降级解析 | 阶段七原方案 + 页面"CATIA 不可用：允许降级" | 未做 | 目前只返回可重试错误码，由调用方决定是否转 STEP 链路；服务本身不自动切 |
| B5 | 服务重启后自动重排未完成任务 | 阶段七原方案 | 未做 | 状态虽落盘 `job.json`，重启后不会自动续跑 |
| B6 | 图形化 PMI 折线重建 | 第五/六章（OCR/智能体/人工确认链路） | 只做了覆盖对比（38 条） | 图纸式标注无法在系统里还原成图形 |
| B7 | 材料/热处理自然语言结构化 | 阶段三边界 | 只原样保留字符串 | `HRC35~44` 未拆成硬度上下限，工艺推理需自行解析 |
| B8 | 草图尺寸并入配对第 5 通道 | 阶段三建议 | 未做 | 尺寸类匹配率（58.8%）本有提升空间 |
| B9 | 三维模型截图导出（P2） | 第二章 | 未做 | 解析档案里没有截图 |
| B10 | 设计公式 Relations（P2） | 第二章 | 未做 | 参数间的公式关系丢失 |
| B11 | 引擎管理/降级策略的页面联动 | 第七章 | 依赖 B1 | — |

### 6.3 C 类：阶段八及以后（本来就不在本次范围）

| # | 未实现项 | 说明 |
|---|---|---|
| C1 | 参数化毛坯生成 | 设计第十一章 |
| C2 | 工序三维模型生成 | 需要工序级加工几何、余量、坐标系、实体布尔运算，不能靠 COM 自动完成 |
| C3 | 材料去除几何计算 / 切削仿真 | 同上 |
| C4 | 工序图自动生成 | 同上 |
| C5 | 加工前后模型差异分析 | 同上 |
| C6 | CATIA CAA RADE 二次开发 | 设计明确"目前没必要进入" |

### 6.4 已知的技术债 / 风险

| # | 项 | 风险 |
|---|---|---|
| D1 | 原生 PMI 的几何引用是 CATIA 标签（`零件几何体/旋转体.N/面`），与 OCCT 的 `GEOMETRY_FACE_NNN` 不同源 | 点标注还不能高亮三维面，需在面级配对补映射（A1 的下游） |
| D2 | `ctx.nativeHints()` 是新 worker API | 旧版 worker 调用会失败，发布计划需版本配套校验 |
| D3 | 阶段六提示只给候选与证据，不自动改特征归属 | 24 条审核队列需人工过一遍才见效 |
| D4 | 单实例并发 = 1（STA 硬约束） | 大模型排队明显，需靠多节点横向扩展（依赖 B2） |
| D5 | `JobTimeoutError` 标记可重试 | 慢模型可能被重复解析 |
| D6 | 前端 `catpartEnabled` 现在同时看原生服务与转换器 | 配置缺失时错误提示已统一为"CATIA 原生服务"，但运维需知道有两个入口 |

---

## 七、验收汇总

| 层次 | 脚本 | 结果 |
|---|---|---|
| 服务基础 | `smoke_service.py` | 13/13（阶段七复跑 18/18） |
| 异常路径 | `smoke_failure.py` | 5/5 |
| 语义层 | `smoke_semantics.py` | 17/17 |
| 融合层 | `smoke_fusion.py` | 17/17 |
| 识别引擎接入 | `smoke_recognition.py` + `verify_engine_injection.py` | 20/20 + 通过 |
| 稳定性 | `smoke_stability.py` / `smoke_stability_http.py --with-parse` | 22/22 / 15/15 |
| 端到端 | `smoke_upload_e2e.mjs` | 20/20 |
| 引擎回归 | `backend/cad-analysis/test_feature_engine.py` | 19 通过 / 1 跳过（环境） |
| 前端单测 | `nativeRecognition.test.js`、`CatiaAnnotations.test.js` | 2/2、3/3 |
| 前端 CAD 模块 | `src/api/cad` 全量 | 78/80（2 条既有失败，`manufacturingModel.test.js`，与本次零改动） |
| 前端分析页 | `src/features/cad-analysis` | 33/34（1 条既有失败，`StepPmiDetails.test.js`） |

---

## 八、与设计稿的偏差（诚实记录）

1. **阶段七只做了一半**：设计写的是"内网部署与稳定性测试"，实际只做稳定性，部署全部推迟（用户决策）。
2. **引擎管理页面完全没做**：设计第七章画了完整卡片，这次一行前端都没写。
3. **目录有合并也有新增**：4 个 extractor 合并进 `design_data.py` / `pmi.py`；额外新增 `capability`/`vba`/`errors`/`manufacturing_semantics`/`fusion`/`recognition` 六个模块，设计稿没提但实现必需。
4. **`exporters/step_exporter.py` 没单独建**：只有一次 `ExportData` 调用，内联在 `handlers._export_step`。
5. **设计说"几何这一层绕不开 STEP"，实测被强化**：V5R20 连 AP242 都没有，所以原生通道是唯一的 PMI 来源，比重比原设计更高。
6. **设计说"材料信息 P1"**：实际 `MaterialManager` 挂不上，改为字符串解析，效果达到但路径不同。
7. **设计说"几何测量 P1"**：实测 R20 不可用，等同降级为不可做。

---

## 九、下一步建议（按优先级）

| 优先级 | 事项 | 理由 |
|---|---|---|
| P0 | 补「解析引擎管理页面」+ `/v1/health` 可视化 | 没有它，现场排障只能看日志；也是设计第七章的承诺 |
| P0 | 面级绑定的人工确认界面（候选面组 → 点选） | 把 25% 唯一率之外那 30 条歧义收敛，PMI 才能真正指导加工 |
| P1 | 内网部署：独立 CAD 账户、交互式会话、单实例、共享盘、FTA 许可证核验 | 设计第九章的清单，一条都没验证过 |
| P1 | 自动降级：CATIA 不可用 → 自动转 STEP 链路并记录缺失项 | 现在靠调用方判断，容易各写一套 |
| P1 | 工艺推理前端消费 `unified-manufacturing-package.json` | 包已稳定，但下游还没真正吃 |
| P2 | 草图尺寸并入配对第 5 通道 | 尺寸类匹配率有提升空间（58.8% → 更高） |
| P2 | 材料/热处理结构化（`HRC35~44` → 下限/上限） | 工艺推理需要数值而非字符串 |
| P2 | R32 升级评估 | 只为 GD&T 与粗糙度，不为尺寸 |
| P3 | 阶段八：毛坯/工序模型/工序图 | 依赖工艺路线与余量数据，且需实体布尔能力 |

---

## 十、文档关系

```
本报告（总）
├─ 阶段一  CATIA原生解析能力探测报告.md
├─ 阶段二  CATIA解析服务阶段二报告.md
├─ 阶段三  CATIA原生设计数据解析阶段三报告.md
├─ 阶段四  CATIA原生PMI制造语义解析阶段四报告.md
├─ 阶段五  CATIA与OCCT数据融合阶段五报告.md
│           CATIA面级配对原型报告.md（前置原型）
├─ 阶段六  CATIA原生特征与OCCT融合识别阶段六报告.md
├─ 阶段七  CATIA解析服务稳定性测试阶段七报告.md
├─ 追加    CATPart上传链路打通原生服务报告.md
└─ 设计源  .workbuddy/tmp/dump.md（右侧对话原文，不入库）
```

> 本报告所有数字均来自本机实测（CATIA V5R20 + A092-0003 活塞杆），未做推断性夸大；不可知项一律标 `UNSPECIFIED` / `null` / `AMBIGUOUS`，不编造。
