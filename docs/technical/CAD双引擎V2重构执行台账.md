# CAD 双引擎融合 V2 重构执行台账

> 用途：记录 AUD-01～AUD-13 的处理进度、改动文件、实际测试证据与遗留问题。
> 每次开始新的开发任务前必须先读本文件，恢复当前重构进度，避免重复开发。
> 基线：S0/S1 为 `main` / `e666e7f`；S1.1 + S2 审查基线 `main` / `d9779a6`（已合并为 `53a8f2b`）；S3 分支 `refactor/cad-dual-engine-v2-s3`（基于 `53a8f2b`）
> 工作区：`D:/projectCode/smart-process-planning`
> 状态取值：NOT_STARTED / IN_PROGRESS / BLOCKED / PARTIAL / VERIFIED
> 最近更新：2026-12-10（S4 剩余业务融合，见 §21）

## 1. 环境与基线事实（S0 起，S3 更新）

| 项目 | 实测结果 | 说明 |
|---|---|---|
| 分支 / HEAD | `refactor/cad-dual-engine-v2-s3`（基于 `main` / `53a8f2b`） | S1.1+S2 已 ff-only 合并到 `main`；S3 改动在独立分支，合并由用户决定 |
| Node / npm | v22.23.4 / 10.9.9 | 前端为 Vitest 环境 |
| Python（系统） | 3.13.14 | 无 pytest，**不作为后端测试入口** |
| Python（CAD venv） | `.venv-cad` 3.12.14，OCP 可导入，**pytest 9.2.0 已装** | 后端全量可执行（141 passed / 27 skipped） |
| 前端依赖 | `frontend/node_modules` 已安装 | `npx vitest run` 可执行 |
| 后端单测基线 | **已解除 BLOCKED**：`backend/cad-analysis` 141 passed, 27 skipped, 54 subtests passed（354.36s） | S1.1-6 补齐 pytest 后执行 |
| S3 新增单测 | `services/catia-parser/tests/` **76 passed**（语义规则 16 / 映射场景 19 / PMI 关联 18 / 注册表 8 / 身份双 Hash 15） | 2026-12-08，`.venv-cad` |
| 前端 CAD 单测基线 | **16 文件 / 99 用例全通过**（含 B-01 两个原失败用例） | 见第 4 节 |
| CATIA 实机 | **已实测**：CATIA V5R20，`CNEXT.exe 5.20.0.9268`，`Release=20`，COM CLSID `{87fd6f40-e252-11d5-8040-0010b5fa1031}` | S2 探测 + 实机业务链路均在 2026-12-08 本机执行 |
| 实机样件 | `backend/target/s2-probe/2026-12-07/workcopy-A092-0003.CATPart`（2,008,659 B / sha256 `b6a6e1c6…41b44`） | 只读工作副本，原件未被修改 |
| S3 实机产物 | `backend/target/s3-probe/2026-12-08/`（`s3-geometry-probe.json`、`native-geometry.json`、`native-parse/native-model.json`、`job-occt/{result,geometry-context}.json`、`geometry-mappings.json`、`pmi-associations.json`、`semantic-model.json`、`evidence-identity.json`） | 全部本次实机生成；目录已 gitignore |
| 既有原生样本 | `backend/target/catia-jobs/*/native-model.json` 28 份（同一 A092-0003 多次运行） | 只读引用；未修改、未上传 |

## 2. AUD 问题台账

状态说明：S1 = 业务止血与无损保留阶段。

| 编号 | 问题 | 当前阶段 | 状态 | 涉及文件 | 处理摘要 |
|---|---|---|---|---|---|
| AUD-01 | 离线融合模块未进入上传主链路 | S1 部分（完整编排在 S4） | PARTIAL | `localCadAnalysis.js` | 原生证据已统一进入查询/审核/归档/重解析；matcher/fuse/hints 仍未进主链路（S4） |
| AUD-02 | 213/213 误称跨引擎映射，序号对齐不安全 | S3 完成 | **VERIFIED** | `geometry_registry.py`（新增）、`fusion/geometry_mapping.py`（新增）、`analyze.py` | 单一注册表 `S001-F######`（与既有口径一致）；跨引擎映射改为"证据关系"，117 组 1:1 VERIFIED + 48 组 1:N HIGH，覆盖 165/165、认领 213/213、冲突 0；`audit()` 守恒复核通过。旧"213/213 映射率"口径作废（覆盖率≠准确率） |
| AUD-03 | 接口限制结论过早 | S2 完成 | VERIFIED | `s2_probe.py`（新增，正式探测脚本） | 2026-12-08 实机重测 277 条探测（188 ok / 89 fail），三路对照；能力矩阵与真实限制见报告 §4–§8、§11。结论：面可选中/可测/可签名，`CreateReferenceFromBRepName` 全失败，STEP 仅 AP203 无 PMI |
| AUD-04 | PMI 候选匹配规则可能错绑 | S3 完成 | **VERIFIED** | `fusion/pmi_association.py`（新增） | 两个独立过程分离；候选集合 + 形成依据 + 8 态；基体级作用域一律不确认（本次 37 条全 CANDIDATE、0 VERIFIED）；禁止按序号/唯一候选确认；人工确认入口保留算法判定 |
| AUD-05 | 原生语义在 JS 适配层二次丢失 | S1 完成（S3 补规则矩阵） | PARTIAL | `nativeRecognition.js`、`cadRequirements.js`、`CatiaAnnotations.jsx` | 保留上下限、语义/非语义状态、原始字段、材质牌号；不再伪造单位与直径、面级"确定"。S2 实测补充：粗糙度参数名/单位、尺寸类别、PMI 位置在 R20 上无接口 |
| AUD-06 | 查询、审核、归档、重解析使用不同数据来源 | S1 完成（跨作业映射 S3） | PARTIAL | `localCadAnalysis.js`、新增 `cadEvidence.js` | 新增单一证据入口，GET/review/snapshot/save/重解析同源；S1.1 补强：证据校验按"是否登记"判定，删除/篡改/损坏全覆盖，重解析先校验后复制（`localCadAnalysis.js` L138/L156/L173/L572/L634） |
| AUD-07 | 两套"统一数据包"形成独立事实来源 | S1 兼容层（转正 S4） | PARTIAL | `manufacturingModel.js` | 原生包作为证据，manufacturingModel 仍是唯一权威；新增原生资产与来源字段；S1.1 增 `source.fusionStatus/dataReadiness` |
| AUD-08 | 制造语义与交叉校验规则不严谨 | S3 完成 | **VERIFIED（后端）** | `semantics/rules.py`、`semantics/builder.py`（新增）、`parser.py`、`main.py` | 16 类形位公差基准矩阵 + 7 态基准判定（MISSING_DATUM 0 条，UNREADABLE 5 条，依据 `reference_frame` 2/40 实测）；尺寸类型 16 确认/1 假设/0 默认线性；粗糙度参数一律 UNKNOWN；单位标 `INFERRED_BY_PART_PARAMETERS`；偏差与绝对极限分离；0 与 null 分离。前端 `nativeRecognition.js` 侧保持 S1 结论，S4 接线 |
| AUD-09 | 原生提示未真正参与识别 | S4/S5 | NOT_STARTED | `analyze.py`、`native_hints.py` | 未生成 `native-design-hints.json` |
| AUD-10 | 三维 PMI 与制造要求联动不足 | S6 | NOT_STARTED | `CatiaAnnotations.jsx`、`CadAnalysisPage.jsx` | S2 实测：R20 无 PMI 位置/引线/视图接口，三维联动只能做"列表↔面"间接联动 |
| AUD-11 | 部分成功、降级与超时契约不一致 | S1 完成（队列/取消 S7） | PARTIAL | `nativeCatiaClient.js`、`localCadAnalysis.js` | 区分 `DUAL_SOURCE`/`GEOMETRY_ONLY`/`NATIVE_ONLY`/`FAILED`；STEP 失败不再丢原生；请求级超时。**S2 实测新增**：服务端 `timeoutSec` 不打断进行中的 COM 调用，模态框阻塞时 `cancel` 无效（需 S7 处理） |
| AUD-12 | 验收目标偏离实际制造正确性 | S1 测试层 + S2 实机 E2E + **S3 场景/守恒复核** | PARTIAL | 新增测试文件 + `frontend/tests/e2e/cad-s2-e2e.mjs` + `services/catia-parser/tests/test_*.py` | 链路级单测 + 实机全链路回归 + S3 的 10 类场景（脚本模拟，非人工核对）+ 面积总账/唯一认领/加权形心/拆分邻接四项守恒复核；**仍无人工真值集，准确率不可计算**——这是 PARTIAL 的唯一原因 |
| AUD-13 | 正式环境运行边界未闭合 | S7 | NOT_STARTED | — | 未部署、未验证 |

## 3. 逐项：证据 / 根因 / 方案 / 实际完成 / 测试 / 遗留 / 回滚

### AUD-01 离线融合未进主链路（PARTIAL）

- 证据（当前 HEAD 实码）：`frontend/src/api/cad/localCadAnalysis.js` `execute()` L162-L247：CATPart 只调用 8710 取 `native-model.json` + `input.step`，随后 `runPython` 完成 OCCT/识别，最后把 native 挂到 `result.catiaNative`（L224-236）。全链路无 `matcher`/`unified_package`/`native-design-hints.json` 调用；`analyze.py` `read_native_hints()` 只是可选读取，主链路不产出。
- 根因：融合能力停留在离线 CLI；编排入口缺失。
- S1 实际完成：不新增融合编排（属 S4）；先把原生证据接入统一入口，使"是否读到原生""原生进入了哪一步"可追溯。
- 遗留：S4 建编排入口；S5 提示注入。

### AUD-03 接口限制结论过早（S2 实机重测，VERIFIED）

- 证据：S0/S1 阶段的能力结论全部来自既存产物推断，没有一次真实 COM 调用。
- 本次实测（2026-12-08，CATIA V5R20 / CNEXT 5.20.0.9268）：
  - `Selection.Search("Type=面,All")` = 165、`Type=边线,All` = 362；英文检索式 `Type=Face,All` / `Type=Edge,All` 一律报错（**必须用本地化类型名**）；
  - `SelectedElement.Reference.Name` 可读（745 字符 BRep 名），同会话两次一致、关闭重开后一致（10 样本）；
  - `Part.CreateReferenceFromBRepName` 对 `Selection_RSur:(…)`、bare 形式、pycatia 包装**三种全部失败**；
  - `SPAWorkbench.GetMeasurable` 可用，面积/周长/圆柱半径可读，**面积单位实测 m²**；`GetCenter/GetAxis/GetPlane/GetDirection/Volume` 对 Face 全失败；
  - FTA 语义：`roughness.field(2)` 10/10、`tolerance_zone` 7/7、`material_condition` 7/7、`datum_simple` 1、`reference_frame` 1、`dimension_limit.nominal_value` 17/17；上下限仅 4/17；`Dimension3D`/`Unit`/受控半径/`iX/iY/iView` 无接口；
  - `UserSurfaces.Count=29` 但 `Item(i)` 全失败；
  - STEP 导出 = `CONFIG_CONTROL_DESIGN`（AP203），PMI 实体计数全 0，几何 `ADVANCED_FACE` 213。
- 结论：AUD-03 的"接口限制结论过早"已用实机校正，能力矩阵落在报告 §4–§8；真实限制落在 §11。
- 遗留：AP242 与多体零件未测（见第 7 节）。

### AUD-05 原生语义二次丢失（S1 完成，S2 补充实测边界）

- 证据：`nativeRecognition.js` L45-L83：`toTolerance()` 丢弃 `dimension_limit.lower/upper`，并把公差值硬拼 `mm`；`unit: kind === 'dimension' ? 'mm' : undefined` 无条件默认 mm；`is_diameter: false` 硬编码；`geometry_link` 只要有特征级字符串引用就写"确定"；`NATIVE_KINDS` 缺 `FTA_Dimension` → 落成 `tolerance`；`toRequirements()` 把材料牌号塞进 `technical_notes`，`material.name` 只放 `type`（Steel）。`cadRequirements.js` L46-L70 只读 `row.tolerance?.value`、`prefix_suffix`。
- 根因：适配层用"能显示就行"的字段集合，没有按原生字段逐项无损映射；且允许默认值兜底。
- 修复：见第 5 节"实现清单"。
- 遗留：面级证据与映射（S2/S3）；GD&T 基准适用性矩阵（S3）；结构化材料编辑的完整交互（S6）。

### AUD-06 数据来源不一致（IN_PROGRESS→本次修复）

- 证据：
  1. `localCadAnalysis.js` L319-L322：GET 用 `nativeRecognition(readJson('native-model.json'))` 造 `recognitionFolder`；
  2. L357：`save-result` 仅 `inputKind === 'CATIA_FOLDER'` 读识别包，CATPart 传 `null`；
  3. L542-L551：`review` 中 `reviewManufacturingRequirement`/`confirmAllStepPmi` 同样只有 CATIA_FOLDER 有包，CATPart 传 `null` → 页面能看到 40 条，审核侧找不到要求；
  4. L64-L67 `cadArtifactHashes()` 未登记 `native-model.json`；
  5. L458-L459 重解析只复制 `input.step`，不复制 `native-model.json`。
- 根因：三条路径各写一套"证据在哪"的判断，CATPart 分支只补了 GET 一处。
- 修复：新增 `cadEvidence.js` 单一入口 + 原生文件纳入 hash + 重解析整套复制。
- 遗留：跨作业几何 ID 映射（S3）；旧作业（无 native hash）按"未登记"处理并在报告标注。

### AUD-11 部分成功/降级/超时（IN_PROGRESS→本次修复）

- 证据：`nativeCatiaClient.js` L36-L40：任务成功后**无条件** `copyFile(input.step)`，而服务端 `handlers.py` `_export_step()` 失败时只写 issue、`artifacts` 不含 `input.step`（L110）→ ENOENT → 被 `execute` L175-179 当作 `CATIA_NATIVE_FAILED`，原生 PMI 全部丢弃。`fetch` 无单次超时，只有 6 分钟总期限。原生服务配置存在但失败时不会尝试独立转换器。
- 修复：客户端返回 `{ native, stepExported }`，仅在有 STEP 时复制；原生成功但无 STEP 时先尝试独立转换器；仍无 STEP 则 `NATIVE_ONLY`（原生证据保留、禁止几何依赖归档）；`fetch` 加单次超时与总时限；原生服务失败时降级到转换器。
- 遗留：队列持久化、取消/迟到结果幂等（S7）。

### AUD-12 验收目标偏离（IN_PROGRESS）

- 修复：新增链路级单测覆盖"原生字段→审核→归档→推理"；不修改任何已有断言以掩盖缺陷（既有 2 个失败保留为基线缺陷 B-01）。

## 4. 基线缺陷（开工前已存在，本次不掩盖）

| 编号 | 现象 | 命令 | 处理 |
|---|---|---|---|
| B-01 | `manufacturingModel.test.js` 2 个用例失败：`采用候选时须保留候选原文` | `cd frontend && npx vitest run src/api/cad` | **S1.1-5 已按根因修复**：问题在 `cadResultSnapshot.js` 把结构化派生显示串当成"候选原文"，改为只对真正带 `rawText` 的候选做保留校验。断言未删、标准未降，现 8/8 通过 |

> 前端基线：`Test Files 1 failed | 12 passed (13)`，`Tests 2 failed | 78 passed (80)` → 现状 `16 passed / 99 passed`。

## 5. S1 实现清单（本阶段已落地）

| 文件 | 关键改动 | 对应 AUD |
|---|---|---|
| `frontend/src/api/cad/cadEvidence.js`（新增） | 唯一证据入口 `loadCadEvidence` / `cadEvidenceFiles` / `copyCadEvidence` | AUD-06 |
| `frontend/src/api/cad/localCadAnalysis.js` | GET/review/save 统一走 `evidenceFor`；hash 纳入 `native`；重解析复制原生证据；`engineMode`/`completion`/`diagnostics`；删除 `result.catiaNative` | AUD-06、AUD-11、AUD-01 |
| `frontend/src/api/cad/nativeRecognition.js` | 上下限、语义/非语义、原始字段、基准代号无损；不默认单位/直径；`FTA_Dimension`→尺寸；牌号回归 material | AUD-05、AUD-08 |
| `frontend/src/api/cad/cadRequirements.js` | 原生候选按读到字段生成；材料牌号候选；证据指向 `native-model.json` 并标来源方法 | AUD-05、AUD-07 |
| `frontend/src/api/cad/nativeCatiaClient.js` | `{native, stepExported, artifacts}`；先落原生再处理 STEP；请求级超时 | AUD-11 |
| `frontend/src/api/cad/manufacturingModel.js` | `assets.native`、`source.nativeSha256/pmiSource/engineMode`、`acquisition` | AUD-07、AUD-06 |
| `frontend/src/features/cad-analysis/RequirementReview.jsx` | 材料字段编辑器、材料显示、原生牌号预填 | AUD-05、AUD-08（材料） |
| `frontend/src/features/cad-analysis/CatiaAnnotations.jsx` | 尺寸上下限展示；不再凭空声称"未注公差" | AUD-05 |
| `frontend/src/api/cad/localCadPreview.js` | STEP 导出失败时明确报错 | AUD-11 |
| 测试 | `cadNativeChain.test.js`、`cadNativeRequirement.test.js`、`nativeRecognition.test.js`（重写）、`RequirementReview.material.test.js` | AUD-12 |

## 5.1 S1.1 补充修复清单（本次落地）

| # | 修复项 | 代码位置 | 关键改动 | 验证 |
|---|---|---|---|---|
| 1 | 证据 Hash 校验漏洞 | `localCadAnalysis.js` L138 `verifiedEvidenceBytes` / L156 `evidenceFor` / L173 `copyVerifiedEvidence` / L572 / L634 `readVerifiedResult` | 按"是否已登记"判定；删除→`CAD_ASSET_MISSING`，篡改/损坏→`CAD_ASSET_HASH_MISMATCH`；重解析先校验后复制，禁止重算 Hash 洗白 | `cadEvidenceIntegrity.test.js` 8/8 |
| 2 | 解析状态定义 | `localCadAnalysis.js` L275-278 / L323-326 / L365；`manufacturingModel.js` L120-121 | `engineMode`/`fusionStatus`/`completion`/`dataReadiness` 四字段分离；双源到齐 = `DUAL_SOURCE + NOT_STARTED`；旧 `FUSED` 读取归一 | 同上 + `cadNativeChain` |
| 3 | CATIA_FOLDER 旧包兼容 | `cadRequirements.js` L8 `isCatiaSource` / L128 `catiaOrigin` / L76 `folderAnnotationValues` / L101 `nativeCandidate` / L241-242 | COM 与旧包证据分开（`native-model.json` vs `pmi.json`）；旧包 `tolerance.mode/fit/fallback_standard`、`placement`、`datum_labels` 原样保留 | `cadEvidenceIntegrity`（旧包用例） |
| 4 | PMI 标识稳定性 + 错误继承门禁 | `extractors/pmi.py` L204-208；`nativeRecognition.js` L84-92；`cadRequirements.js` L138-152 | `nativeId = 标注集/标注名`，序号仅展示；不稳定身份的要求 id 带作业作用域，跨作业不可复用；缺字段 fail closed | 顺序反转用例 + `cadNativeRequirement` 新增门禁用例 |
| 5 | 零值形位公差审核缺陷 | `cadResultSnapshot.js` L73-79 | "保留候选原文"仅对带 `rawText` 的候选生效 | `manufacturingModel.test.js` 8/8（未删断言） |
| 6 | Python 测试条件 | `.venv-cad` 补 pytest 9.2.0 | 后端全量可执行 | 141 passed / 27 skipped / 54 subtests |
| 7 | 补充业务测试 | `cadEvidenceIntegrity.test.js`（新增 8 例）、`cadNativeRequirement.test.js`（+1 例）、E2E | 删除/篡改/重解析/旧包/部分成功/真实规划输入/未确认阻断 | 见第 6.1 节 |

## 5.2 S2 实机探测清单（本次落地）

| 项目 | 内容 |
|---|---|
| 探测脚本 | `services/catia-parser/app/s2_probe.py`（新增，正式脚本） |
| 运行命令 | `.venv-cad/Scripts/python.exe -m app.s2_probe --part <CATPart> --out <目录>` |
| 产物 | `backend/target/s2-probe/2026-12-07/s2-probe.json`（277 条探测：188 ok / 89 fail）、`s2-probe-run1.json`（首轮对照）、`export-probe.stp`（881,634 B） |
| 实机业务回归 | `frontend/tests/e2e/cad-s2-e2e.mjs` → `backend/target/s2-probe/2026-12-07/e2e-report.json`（4m10s，全链路 SUCCEEDED） |
| 关键结论 | 面可选中（165）/可测（面积 m²、周长、圆柱半径）；`CreateReferenceFromBRepName` 三种形式全失败；FTA 语义按类型可读（粗糙度 10/10、公差带 7/7、材料条件 7/7、基准 1、基准框 1、公称值 17/17）；STEP 仅 AP203 且 PMI 全 0 |
| 真实阻塞记录 | ① 服务侧 `Dispatch` 拉起的 CATIA 无许可证配置 → 模态框卡死采集 6 分钟以上；② 前端 360s 作业期限到期即放弃，服务端 `timeoutSec` 不打断进行中的 COM 调用 |

## 5.3 S3 实现清单（本次落地）

| # | 子阶段 | 代码 | 关键改动 | 实测 |
|---|---|---|---|---|
| 1 | S3.0 接口补充探测 | `app/s3_probe.py`（新增） | 四路对照（typeinfo / 裸调用无参 / 裸调用出参 / VBA 强类型精确宽度）+ 宽度扫描；`CreateReferenceFromBRepName` 3 形式 × 6 上下文；宏录制对照 | 产物 `backend/target/s3-probe/2026-12-08/s3-geometry-probe.json`；`GetCOG` 9/9、`GetPlane` 3/3、`GetPointsOnAxis` 6/6、`GetAxis` 6/6、`GetDirection` 6/6、`GetCenter` 0/9（面）、`GetPointsOnCurve` 0/9；BRep 回建 18 次全失败 |
| 2 | S3.1 原生几何提取 | `app/extractors/geometry.py`（新增）+ `handlers.py` 新增 `geometry` 作业 | 全量面/边采集、原生身份、构造特征链、作用域校验；`HybridBodies` 多属性名回退 | 165 面 / 362 边；形心 165、平面 28、轴线 60、边中点 153；`scopeVerified=true`，辅助几何面 0；digest `dafe1ef4…`（可复现）；2m27s |
| 3 | S3.1 规范注册表 | `backend/cad-analysis/geometry_registry.py`（新增）+ `analyze.py` | 单次遍历、`S001-F######` 唯一身份、面积/周长/半径/轴线/形心/包围盒/边环点数/邻接/签名 | `{"stage":"GEOMETRY_CONTEXT","faces":213,"signatureMs":4020}`；**修复 `perimeterMm` 全 null**（cadquery 2.8 `Face` 无 `Length()`）→ 213/213 |
| 4 | S3.2 跨引擎映射 | `app/fusion/geometry_mapping.py`（新增） | 坐标系先验证、证据分级、1:1/1:N/N:1/N:M、冲突、人工确认、`audit()` 守恒复核 | 117 VERIFIED + 48 HIGH；coverage 1.0、verifiedRate 0.7091、冲突 0；audit 5 项 0 失败；面积总账差 −0.0387 mm²（1.3e-7） |
| 5 | S3.3 制造语义 | `app/semantics/rules.py` + `builder.py`（新增）+ `parser.py` / `main.py` 切换 | 基准矩阵 16 类 + 7 态判定；尺寸类型多证据并列；单位来源分级；偏差/极限分离；粗糙度参数 UNKNOWN | 40 实体：类型确认 16 / 假设 1（**该 16 条已被 S4.0 作废，见 §12**）；`MISSING_DATUM` **0**、`DATUM_UNREADABLE` 5、`NOT_APPLICABLE` 2；粗糙度 10 条全 `parameter=UNKNOWN` |
| 6 | S3.4 PMI 关联 | `app/fusion/pmi_association.py`（新增） | 特征作用域并集 + 双语特征别名 + 几何量证据 + 8 态；基体级作用域不确认 | 40 条：37 候选（92.5%）、3 文本无目标；VERIFIED 0、CANDIDATE 37；`candidateSetUsable` 全 false |
| 7 | S3.5 身份与证据 | `app/fusion/identity.py`（新增） | 完整性 Hash（保序）/ 语义 Hash（规范化 + 基准保序）、作用域 `scopeKey`、重名/不稳定身份审计、复制证据先校验 | `evidence-identity.json`：scopeKey `6e9eb2ef…`、combined `bdfc25cd…`、semantic `76efdb9b…`、`identity.ok=true` |
| 8 | 解析产物缺陷修复 | `parser.py`、`extractors/pmi.py` | `pmi.interfaces` 落盘（原被整段丢弃 + `Observed` 不可序列化） | `reference_frame` 2/40、`tolerance_zone` 7/40、`dimension_limits` 4/17 等真实统计可见 |
| 9 | 测试 | `services/catia-parser/tests/test_*.py`（4 个新增，76 例） | 10 类场景 + 语义规则 + 关联 + 注册表 + 双 Hash | 76 passed |

## 6. 改动记录与实测（按文件/命令）

### 6.1 测试命令与实际结果

| 命令 | 结果 |
|---|---|
| `cd frontend && npx vitest run src/api/cad` | **16 文件 / 99 用例全通过**（B-01 两个原失败用例已修） |
| `cd frontend && npx vitest run src/features/cad-analysis` | **34 / 35 通过**（S3 收盘复跑）。1 条既有失败 `StepPmiDetails.test.js > prompts for the conflict acknowledgement…`：`git diff main HEAD -- frontend/src/features/cad-analysis/` 为空（与 main 字节一致，S3 未改前端）；单跑 1 次过、连跑 3 次败、`--testTimeout=20000` 过且单体 8.5s → `findByText` 默认 1s 等待在 CPU 被后端 pytest 占满时不够，属时序敏感用例。临时诊断用例验证**拦截有效**（未勾选冲突时 `onSave` 调用 0 次，提示在时序允许时正常渲染），不是放行缺陷。**修正 S0/S1 记录**：此前"35 全通过、抖动未复现"的说法对当前分支不成立 |
| `cd frontend && npx eslint src/api/cad src/features/cad-analysis tests` | 0 问题 |
| `cd frontend && npx vite build` | 成功（53.68s，仅既有 chunk > 500 kB 告警） |
| `cd backend/cad-analysis && .venv-cad python -m pytest -q` | **141 passed, 27 skipped, 54 subtests passed**（S3 收盘 500.28s；基线 354.36s，用例数与结果集完全一致，注册表接入无回归） |
| `cd services/catia-parser && ../../.venv-cad/Scripts/python.exe -m pytest tests/ -q` | **76 passed**（S3 新增 5 个文件：语义规则 16 / 映射场景 19 / PMI 关联 18 / 注册表 8 / 身份与双 Hash 15） |
| `python -m app.s2_probe`（实机） | 277 条探测 / 188 ok / 89 fail；无 fatal |
| `node frontend/tests/e2e/cad-s2-e2e.mjs`（实机） | 全链路 SUCCEEDED（4m10s），归档 `CAD-93C311A6`，规划输入 2 条 |

### 6.2 真实产物量化核对（既存实机结果重映射，不是新实机运行）

| 指标 | 实测 | 口径 |
|---|---|---|
| 样本数 | 21 份 `native-model.json` | `backend/target/catia-jobs/*` |
| 标注总数 | 840 | — |
| 读到上下限的标注 | 84 | `limitsSpecified=true` 且 lower/upper 为数值 |
| 上下限无损保留 | 84（100%） | 映射后 `limits` 与原字段一致 |
| 尺寸行被强加 mm | 0 | `unit === null` |
| 牌号丢失 | 0 | `material.grade` 与原值一致 |
| 页面可见 / 审核可用（两个真实 CATPart 作业） | 40 条 / **0 条 → 45 条** | 修复前后同目录同产物对比 |
| 证据摘要键 | `original,step,result,model` → `+native` | 旧作业未登记 native 时兼容跳过 |

### 6.3 S3 实机产物量化核对（2026-12-08，CATIA V5R20）

| 指标 | 实测 | 口径 |
|---|---|---|
| 原生面 / 边 | 165 / 362 | `Type=面,All` / `Type=边线,All` |
| 面形心 / 平面 / 轴线 | 165 / 28 / 60 | `GetCOG` / `GetPlane` / `GetAxis`+`GetPointsOnAxis` |
| 边长度 / 边中点 | 362 / 153 | `Length` / `GetCenter`（对边线） |
| 规范面 | 213（62 cyl / 56 torus / 44 bspline / 28 plane / 22 cone / 1 sphere） | `geometry-context.json` |
| 规范面周长可读 | 213 / 213 | 修复前后：0 / 213 |
| 165 vs 213 | 117 组 1:1 + 48 组 1:2 | 无剩余未知项 |
| 映射 | 1:1 117 VERIFIED、1:2 48 HIGH、冲突 0 | `geometry-mappings.json` |
| 面积总账 | 304687.0867 vs 304687.0481 mm²（差 −0.0387） | `audit.checks.AREA_LEDGER` |
| 交叉算法一致率 | 117 / 117（1:1 部分） | "同类型同面积取最近形心"独立判据 |
| PMI | 40 条：候选 37、无目标 3、确认 0 | `pmi-associations.json` |
| 语义 | 17 尺寸（确认 16 / 假设 1 → **S4.0 修正为确认 0 / 假设 17**，见 §12）、10 粗糙度、7 形位公差 | `semantic-model.json` |
| 基准状态 | MISSING_DATUM 0、UNREADABLE 5、NOT_APPLICABLE 2 | `reference_frame` 2/40 为判据 |
| 耗时 | 解析 27s、几何采集 2m27s、注册表 4.0s、映射 3.1s、关联 1.6s、语义 1.1s | 本机 |

## 7. 未验证 / 阻塞清单

| # | 项目 | 状态 |
|---|---|---|
| 1 | CATIA 实机链路（双源、部分成功、真实触发） | **已解除 BLOCKED**：2026-12-08 实机跑通（见第 5.2 节） |
| 2 | 后端 Python 单测 | **已解除 BLOCKED**：141 passed / 27 skipped |
| 3 | B-01 两个既有失败用例 | **已修复**（根因修复，未删断言） |
| 4 | StepPmiDetails 偶发失败 | 本轮未复现（并发负载下仍全通过） |
| 5 | 面级映射、候选匹配 | **已解除**（S3）：映射 165/165、认领 213/213、冲突 0、守恒复核通过 |
| 5b | **绑定准确率** | 仍不可计算：只有 1 个真实样件，**无人工真值集**；S3 的 10 类场景属脚本模拟，不能当准确率 |
| 6 | 原生提示注入 | NOT_STARTED（S4/S5） |
| 7 | 三维 PMI 联动与人工改绑 | NOT_STARTED（S6）；R20 无位置/引线接口，需改方案 |
| 8 | `FTA_Dimension` 映射 | 实机 40 条标注中无该类型，仅夹具覆盖 |
| 9 | AP242 导出与 PMI 保留 | 未验证（仅确认 AP203 无 PMI），需 CATIA 侧协议/许可入口，不做推断 |
| 10 | 许可证前置条件 | 已实测会阻塞；需写入部署检查项 |
| 11 | 服务端超时/取消语义 | 实测 `timeoutSec` 不打断进行中的 COM 调用，`cancel` 无效 → S7 |
| 12 | 原生证据整文件 hash 不稳定 | **已解除**（S3）：完整性 Hash 保序分段 + 语义 Hash 规范化，两者分离 |
| 13 | 跨零件同名标注身份 | **已解除**（S3）：`scopeKey = part + partSha256 + catiaRelease`，语义/完整性 Hash 均带作用域 |
| 14 | 多体零件 / 五轴样本 | **仍未验证**：本次仅单实体 + 2 个空辅助几何体；多体作用域与偏心/斜轴大件容差需 S4 补样本 |
| 16 | PMI→具体面自动确认 | **接口限制**：R20 `geometryRefs` 只到特征级（36/40 为 `旋转体.1`），自动确认 0 条；人工确认入口已就绪 |
| 17 | 边端点坐标 | **接口限制**：`GetPointsOnCurve` 0/9，209 条边无中点；边界证据只能用"长度 + 共享边" |
| 18 | 形位公差基准引用 | **接口限制**：`reference_frame` 2/40（只对 `FTA_ReferenceFrame` 生效）→ 记 `UNREADABLE`，不判缺失 |
| 15 | 旧归档原生摘要补登记 | 未自动执行，等确认 |

## 8. S1/S2 回滚方案

改动仅位于 `frontend/src/**`、探测/回归脚本与文档，未动数据库、未改已发布算法：

```
# 前端（S1 + S1.1）
git checkout -- frontend/src/api/cad frontend/src/features/cad-analysis
rm frontend/src/api/cad/cadEvidence.js \
   frontend/src/api/cad/cadNativeChain.test.js \
   frontend/src/api/cad/cadNativeRequirement.test.js \
   frontend/src/api/cad/cadEvidenceIntegrity.test.js \
   frontend/src/features/cad-analysis/RequirementReview.material.test.js
rm -r frontend/tests/fixtures

# 探测与回归脚本（不参与运行时，可保留）
# services/catia-parser/app/s2_probe.py
# frontend/tests/e2e/cad-s2-e2e.mjs
```

回滚后回到 `d9779a6` 行为（证据校验按"有则校验"、双源仍报 `FUSED`、旧包仍冒充 COM 来源、序号身份可跨作业继承、B-01 两个用例恢复失败）。台账、阶段报告与 `backend/target/s2-probe/` 下的实测产物保留。

## 9. S2 完成情况与 S3 门禁

**S2 已完成**（2026-12-08 实机）：三路对照探测 + 能力矩阵 + 全链路业务回归，详见 `CAD双引擎V2重构阶段报告-S1补充验收-S2.md` §3–§9。

进入 S3 前必须遵守的门禁（S3 已按此执行，保留备查）：

1. **不得假设存在面级引用回建能力**：`CreateReferenceFromBRepName` 在 R20 上对三种书写形式全部失败（S3.0 又用 3 形式 × 6 上下文复核，仍 0 成功），映射必须建立在签名比对 + 几何证据上。
2. **不得把 STEP 当语义来源**：R20 导出只有 AP203，PMI 实体计数全为 0。
3. **不得用整文件 sha256 判证据未变**：S3 已改为"完整性 Hash 保序 + 语义 Hash 规范化"双轨。
4. **不可靠候选不得标 VERIFIED**：S3 实测 PMI 侧 0 条 VERIFIED，全部保留为候选。
5. **不得改已发布加工特征算法**，不得未经授权发布或合并 `main`。

## 10. S3 完成情况与 S4 门禁

**S3 已完成**（2026-12-08 实机）：接口补充探测、原生几何全量采集、规范注册表、跨引擎映射、制造语义规则、PMI 关联、身份与双 Hash，详见 `CAD双引擎V2重构阶段报告-S3.md`。

S3 用实机证据纠正了三条历史结论，后续阶段不得再沿用旧说法：

1. **"R20 读不到面位置/轴线"是错的**——那是调用方式错误（无参裸 COM / Variant 数组 / `ReDim` 动态数组 / 宽度不符）。正确写法形心 9/9、平面 3/3、轴线 6/6、方向 6/6。
2. **"213/213 映射率 100%"作废**——那是按面积唯一配对数的"看起来对上了"。正确口径：117 组 1:1（VERIFIED）+ 48 组 1:N（HIGH），覆盖 100% 但 **VERIFIED 率 70.9%**，且覆盖率≠准确率。
3. **"所有无基准形位公差 MISSING_DATUM"作废**——`reference_frame` 实测 2/40 成功，形位公差根本不暴露基准引用，只能记 `UNREADABLE`；形状公差判 `NOT_APPLICABLE`。本次 MISSING_DATUM = 0。

进入 S4 前必须遵守的门禁：

1. **身份唯一**：跨引擎一律用 `geometryId`（`S001-F######`），`nativeFaceId` 只在 CATIA 侧有效；禁止再引入 `GEOMETRY_FACE_NNN` 之类第三套面身份。
2. **绑定语义不容混用**：只有 `geometryIds` 非空算"已定位"，`candidateGeometryIds` 只能当提示；禁止批量确认候选。
3. **PMI 归属不得越权**：`associationStatus` 非 VERIFIED/HIGH/MANUAL 的标注不得直接生成制造要求；`UNREADABLE` / `UNVERIFIED` 必须透出到审核界面。
4. **未注公差不是 0 公差**：要用一般公差必须作为独立假设记录标准与等级。
5. **新增产物必须纳入前端证据登记**：`native-geometry.json` / `geometry-context.json` / `geometry-mappings.json` / `pmi-associations.json` / `semantic-model.json` / `evidence-identity.json` 都要进 `cadEvidenceFiles` 与 hash 校验，否则"重解析后证据不全"会重演。
6. **几何采集不进主链**：`geometry` 作业 2m27s，必须异步独立运行，不能串到解析主链。
7. **不得擅自动 `main`**：S3 分支验收通过后再合并。

**S3 收盘回归的已知既有问题（不计入 S3 缺陷，但需你裁决）**：前端 `src/features/cad-analysis` 35 条中 1 条失败——`StepPmiDetails.test.js > prompts for the conflict acknowledgement and clears a previous save error when editing a datum`。判定依据三条：① 该目录与 `main` 字节一致（`git diff main HEAD` 为空），S3 未改前端；② 加 `--testTimeout=20000` 通过、单体 8.5s，失败点卡在 `findByText` 默认 1000ms；③ 临时诊断用例证明拦截逻辑正确（未勾选冲突时 `onSave` 调用 0 次，`saveError` 为空时提示正常渲染）。建议后续把该断言改为 `{timeout: 5000}`，本阶段为守边界未改。

## 11. S3 回滚方案

```
# 后端新增模块（可直接删除，无运行时依赖）
rm services/catia-parser/app/s3_probe.py
rm services/catia-parser/app/extractors/geometry.py
rm services/catia-parser/app/fusion/geometry_mapping.py
rm services/catia-parser/app/fusion/pmi_association.py
rm services/catia-parser/app/fusion/identity.py
rm -r services/catia-parser/app/semantics
rm backend/cad-analysis/geometry_registry.py
rm services/catia-parser/tests/test_semantics_rules.py \
   services/catia-parser/tests/test_mapping_scenarios.py \
   services/catia-parser/tests/test_pmi_association.py \
   services/catia-parser/tests/test_geometry_registry.py \
   services/catia-parser/tests/test_evidence_identity.py

# 既有文件改回
git checkout -- backend/cad-analysis/analyze.py \
   services/catia-parser/app/parser.py \
   services/catia-parser/app/handlers.py \
   services/catia-parser/app/main.py \
   services/catia-parser/app/extractors/pmi.py \
   services/catia-parser/app/fusion/unified_package.py
```

回滚后回到 `53a8f2b` 行为：无 `geometry-context.json`、无原生几何采集、PMI 语义仍用旧 `manufacturing_semantics`（默认线性/mm/Ra、无基准即缺失）、`pmi.interfaces` 仍被丢弃。实机产物目录 `backend/target/s3-probe/` 与两份阶段报告保留。

## 12. S4.0 遗留问题修复与安全门禁（2026-12-08）

2026-12-08 的记录覆盖当时列出的 8 项修复和离线重跑。2026-12-09 按 CAD-EXT-05 的 A01～A11 复审后，当前阶段为 **PARTIAL**，S4.1 门禁为 **BLOCKED**。本节的历史数字保留供核对，当前验收见下表。

### 2026-12-09 接管复审结果

复审基线 `81e322d`，保留本地 `b576554` 与远端文档 `af6391e` 的历史。代码位置、前后回归、样件口径、阻塞原因及回滚路径见 [S4.0 复审报告](CAD双引擎V2重构阶段报告-S4.0复审.md)。

| 复审项 | 状态 | 本次结论 |
|---|---|---|
| A01 1:1 矛盾和可选候选 | PARTIAL | 核对否决规则及选中集合，补齐已核验坐标系的轴线偏移否决，缺测仍需补证。 |
| A02 拆分与覆盖 | PARTIAL | 曲面及位置门禁已存在，覆盖边界和多片真值仍缺。 |
| A03 映射组与候选完整性 | PARTIAL | 补齐完整候选和冲突来源，正式消费及规模边界待验证。 |
| A04 尺寸分类 | PARTIAL | 取消候选面确认资格，原 16/17 失效，业务语义链待接。 |
| A05 公差和字段语义 | PARTIAL | 上下限失败与未注分离，复合框及生产链待验证。 |
| A06 PMI 关联和人工确认 | PARTIAL | 候选与几何确认分离，正式业务授权和身份检查未接。 |
| A07 体、坐标系和边测量 | PARTIAL | 单件证据可追溯，多体、斜轴、圆边中心语义待证。 |
| A08 证据、身份、重解析 | PARTIAL | 修复原件、STEP 搬运及已校验字节消费，侧车摘要和作业作用域仍待接。 |
| A09 测试与人工真值 | PARTIAL | 界面门禁复测和样件状态见报告，签署真值缺失。 |
| A10 业务编排顺序 | PARTIAL | 已核对几何注册表、识别入口与旧旁路，正式融合前置待实现。 |
| A11 异构来源及依赖 | PARTIAL | 当前开发客户端仍依赖共享路径，Linux 及跨尝试来源验证待做。 |
| A092-0003 实机及旧包回归 | VERIFIED | COM 采集 40 条 PMI、165 面和 362 边。新 AP203 与旧包 STEP 均可解析，117 条加工特征逐字段一致。 |
| 服务 pytest、CAD API Vitest、ESLint、Vite | VERIFIED | 分别为 105 项通过、100 项通过、静态检查通过、生产构建通过。 |
| 后端与界面完整回归 | PARTIAL | OCCT 后端 157 通过、2 失败、9 跳过。CAD 功能 34 通过、1 超时，超时项独立执行通过。 |
| S4.1 | BLOCKED | P0 和用户阶段验收尚未闭环。 |
| Windows 本地连接器、eDOCr2、Quiddity、可选 AP242 | NOT_STARTED | 使用远端六份设计基线，等待后续专门阶段。 |

| # | 审查意见 | 修复 | 证据 |
|---|---|---|---|
| 1 | 1:1 缺矛盾证据否决 | `contradictions()` 一票否决（周长/半径/方向/轴向/位置任一冲突）；冲突项落盘 | 2 条反例；实机否决 4 条假 1:1 |
| 2 | 1:N 证据不足 | `_surface_agree()`（半径/轴线方向/轴线共线/法向）+ 坐标系门禁 + 多解 `AMBIGUOUS` + 三片以上标限制 | 3 条反例；实机 48 组全部四项成立 |
| 3 | N:1 契约 | 只写 `candidateGeometryIds`；新增 `groups[]`（面积守恒 + 认领）；冲突行清空 `geometryIds` 且 `consumable=false`；audit 增 `INVALID_BINDING`/`GROUP_CONSERVATION` | 3 条反例；实机 48 组守恒全过、audit 8 项全绿 |
| 4 | 尺寸类型过度确认 | 证据分级 `NATIVE_TEXT/VERIFIED_GEOMETRY/MANUAL_CONFIRMATION/CANDIDATE_INFERENCE`，后者降 `HYPOTHESIS` | 5 条反例；实机 **16 → 0 确认**，17 条假设 |
| 5 | 公差不可读≠未注 | 五态 + `representationStatus`（接口确证 vs 比例假设）+ `PARTIAL_FAILED`（同批读到过、本行没读到） | 5 条反例；实机 `UNREADABLE 13 / SPECIFIED 23 / NOT_SPECIFIED 1 / NOT_APPLICABLE 3` |
| 6 | 确认/候选几何混用 | `confirmedGeometryIds` / `candidateGeometryIds` 全程分离；实体分 `geometryFaces`/`candidateGeometryFaces` | 2 条反例；实机 37 → 0 条确认几何 |
| 7 | 人工确认零校验 | 几何身份格式与归属、重复面、审核人/依据、`CONFLICT` 需承认、`scopeKey`、能力 `cad.geometry.confirm`；不通过抛 `ValueError` | 6 条反例 |
| 8 | 反例与重跑 | `tests/test_s40_gates.py` 26 条（先失败后通过）+ 实机四步重跑 + 全量回归 | **103 passed** |

**对 S3 结论的两处作废（后续不得沿用）**

1. **"尺寸类型 16/17 已确认"作废**：证据全来自未确认的候选面 → 现为 **确认 0 / 假设 17**。
2. **"37 条标注已定位几何面"作废**：那是候选并集 → 现为 `geometryFaces=0`、`candidateGeometryFaces=37`。

**S4.0 不改的东西**：原生几何提取器、规范注册表、映射的 117+48 绑定结果均未变
（`mappingDigest` 仍为 `c19a399f…`），只补否决、组结构与契约。

**S4.0 未做/限制**：三片以上拆分（标 `splitLimit.exceeded`，实机 0 例）；
鉴权层不在本服务（`permissions` 由调用方注入，S4.3 接）；`REPRESENTATION_UNKNOWN`
分支已实现但本样件未触发。

**S4 回滚方案**：S4.0 的改动集中在 5 个文件中，`git revert` 对应提交即可回到 S3 行为；
新增 `test_s40_gates.py` 随之删除。实机产物 `s40-*.json` 与 S3 产物并存，便于对比。

## 13. S4.0 P0 补闭环（2026-12-09）

在 `df3af56` 后继续复审。上一轮 48 组 HIGH_CONFIDENCE 拆分属于旧判据口径，本轮不得进入确认字段。完整结果及复跑方式见 [S4.0 复审报告 §8](CAD双引擎V2重构阶段报告-S4.0复审.md#8-p0-补闭环复审2026-12-09)。

| 事项 | 当前状态 | 证据与边界 |
|---|---|---|
| A02 自动拆分覆盖门禁 | VERIFIED | 同一坐标系和有可核验物理参数图的矩形裁剪须通过面积、实测形心、支撑曲面、无越界、无重叠和无缺口校验。其余留候选。真实 R20 样件 48 组回落。 |
| A08/A11 采集及融合清单校验 | VERIFIED | 当前 CATIA 采集收据、Node 开发端读取和严格融合工具校验作业、尝试、来源、文件字节与父摘要。A092-0003 新作业实际产物经严格读取。 |
| A08/A11 正式 Linux 编排及审核身份 | PARTIAL | 完整业务调用、跨设备交接和审核身份迁移仍待后续验收。 |
| A092-0003 实机及旧识别包 | VERIFIED | 新 COM 和 OCCT 产物验证通过。117 组一对一，48 组拆分候选，原生 PMI 37 候选、3 未解、0 确认。旧包 8 文件、40 PMI 可读。 |
| CATIA 服务、CAD API 与功能、ESLint、Vite | VERIFIED | CATIA 服务 114 项通过。前端 23 文件 136 项通过，投影对照用例耗时 4.83 秒。ESLint 和 Vite 均退出 0。 |
| 原 OCCT 两项与全量结果 | PARTIAL | 原退役切换、精确面积用例已定位并在最终全量与定向复测通过。完整套件 156 通过、3 失败、9 跳过，本轮其他波动保留在报告。 |
| S4.1 | BLOCKED | 继续等待用户阶段验收和正式编排授权。 |

## 14. OCCT 全量补验（2026-12-09）

继续使用 `codex/cad-dual-engine-s4-review`。QuickJS guest CPU 预算改由进程用户态与内核态 CPU 用量计算，原有 Python 墙钟限时、内存/栈限制及输出断言保留。原 3 项失败的定向和两轮全量结果见 [S4.0 复审报告 §9](CAD双引擎V2重构阶段报告-S4.0复审.md#9-occt-全量回归补验2026-12-09)。

| 事项 | 当前状态 | 证据与边界 |
|---|---|---|
| 原 3 项失败定位与修复 | VERIFIED | 可控宿主经过时间回归先复现误超时，再验证旧要素认领、无匹配、内存限制和无效输出均按原契约返回。 |
| OCCT 完整后端复测 | VERIFIED | 最终收集 169 项，160 通过、0 失败、9 跳过、63 子测试通过，退出码 0。原 3 项和首轮间歇失败的组合特征用例均在完整运行中通过。 |
| Docker 与缺失 NIST 夹具回归 | BLOCKED | 7 项未配置可信 Docker 与固定镜像，2 项缺对应 STEP 夹具。 |
| S4.1 | BLOCKED | 继续等待阶段验收。 |

## 15. Docker 与 NIST 跳过项补验（2026-12-09）

§14 的 9 项跳过已逐项映射到验收要求。夹具来源、文件哈希、容器镜像与完整复测命令见 [S4.0 复审报告 §10](CAD双引擎V2重构阶段报告-S4.0复审.md#10-补验-occt-全量中的九项跳过2026-12-09)。

| 事项 | 当前状态 | 证据与边界 |
|---|---|---|
| NIST CTC 01 ASME1 AP203 / AP242-e1 夹具 | VERIFIED | 两份官方原件已补齐。AP203 图形 PMI 与 AP242-e1 语义 PMI 的原断言均在定向测试中通过。V5R20 生产链继续采用现有 STEP 协议。 |
| OCCT 测试用 Docker 配置 | VERIFIED | 本机 Docker Desktop Linux daemon 29.7.2 可用。独立测试镜像已按不可变 ID 验证，其中的 worker 与本分支字节一致。 |
| 七项 Docker 与两项 NIST 回归 | VERIFIED | 9 项原跳过用例全部进入同一轮全量且通过。容器结果覆盖本机 Linux 引擎，正式 Linux 服务验证仍待现场执行。 |
| OCCT 完整后端复测 | VERIFIED | 收集 169 项，169 通过、0 失败、0 跳过，63 子测试通过，耗时 1015.44 秒，退出码 0。 |
| S4.1 | BLOCKED | 继续等待用户阶段验收。 |

## 16. S4.1 开发链路（2026-12-09）

用户已通过 S4.0 阶段验收，并授权在开发环境接通几何与识别链路。基线 `784a2db`。本地 Vite 开发模式可设置 `CAD_NATIVE_FUSION=true`，配合 `CAD_NATIVE_CATIA_URL` 和 `CAD_ANALYSIS_PYTHON` 启用同机 CATIA provider。STEP-only 与复用既有 STEP 的重解析继续使用单一 OCCT 注册表。

同机 CATPart 作业分别采集原生模型与原生几何，通过两个 HTTP 作业回执绑定原件、尝试和文件字节。`analyze.py` 用一次 STEP 导入生成规范面注册表，校验并生成融合产物，再把对应的原生提示送入现有 `GeometryContext` 和 QuickJS `nativeHints()`。已发布识别规则沿用原版本。开发结果记录融合清单摘要，候选关联继续保留在作业融合包中。提示只携带原生类别与可归到唯一名称的 PMI 引用，面引用待独立证据确认。

| 事项 | 当前状态 | 证据与边界 |
|---|---|---|
| S4.0 阶段验收 | VERIFIED | 用户已确认，允许进入 S4.1 开发环境。 |
| 同机 CATIA provider、融合与现有特征识别 | VERIFIED | A092-0003 开发作业 `77ed1e66-49ef-4ae2-a07b-e77c52536ab7` 完成两次实机工作副本采集。日志记录规范注册表、融合及识别的先后顺序。 |
| QuickJS `nativeHints()` 接入 | VERIFIED | 用同次实机证据和既有默认 Docker 会话回放，验证算法读到提示、融合摘要及 OCCT 平面，返回 `NO_MATCH`，耗时 3.91 秒，无新增特征。 |
| PMI 审核边界 | VERIFIED | 40 条 PMI 全部保留，37 条有候选、3 条未解、0 条确认。26 条原生提示中 5 条引用 PMI，21 条只带原生类别，0 条带面绑定。 |
| STEP-only 与旧 STEP 文件 | VERIFIED | OCCT 针对性回归 3 项通过，覆盖新接入顺序、忽略目录中陈旧提示文件及旧 STEP 几何。 |
| Linux 服务与 Windows 终端的跨机交接 | NOT_STARTED | 本次验证同机开发 provider。 |
| 正式环境部署 | NOT_STARTED | 本阶段限于开发验证。 |

实机 CATIA V5R20 解析与原生几何 HTTP 作业均在第 1 次尝试成功，关闭了副本并确认作业原件未变。得到 165 个原生面、213 个规范面，建立 117 组验证的一对一映射，48 组拆分仍为候选。融合清单文件 SHA-256 为 `bb5621f1f1ed3c547e98f45ce0c979060ae120bb508c5058720453cbea3f1cdb`，与开发作业结果登记一致。映射覆盖与候选数量用于描述证据分布。

CATIA 服务全量 `119 passed`。CAD API 与功能 Vitest `23` 文件、`136` 项通过。ESLint 和 Vite 生产构建退出码均为 0，Vite 仍报已有大 chunk 提示。日志和验证产物位于 `backend/target/s41-*`，含厂内样件的验证产物仅在本机留存。关闭开发选项可回到既有解析路径。

实机服务首次只复用现有会话时无法通过 `GetActiveObject` 取得 CATIA，随后仅在本机隔离服务启用 COM Dispatch 完成采集。首次证据回放的容器会话返回 `ENGINE_UNAVAILABLE`，后续诊断和新采证据的串行回放均通过。保留现有超时、资源配额和审核阻断，尚未验证负载下的时延稳定性。

## 17. S4.1 冷启动与并发稳定性复查（2026-12-09）

基线 `31e99bb`，Windows 开发主机，CATIA V5R20、Docker Desktop Linux 引擎 29.7.2、固定 Node 基础镜像 `node:24.3.0-alpine`。冷启动指每次为该作业创建全新的受限识别容器。Docker Desktop 已在运行，本轮未把 Docker daemon 重启计入冷启动覆盖。A092-0003 厂内样件、HTTP 回执、作业日志和 SHA-256 验证产物均保存在本机 `backend/target/s41-stability`。

### 首次回放退出原因及修复

- 上轮失败实例 `cad-recognition-2fa226a7ae0042928bba6aca0b1601bf` 的 Docker 内核日志在 13:51:58.858 和 13:52:01.724 先后记录 `CPU Watchdog Timeout (soft)` 与 `CPU Watchdog Timeout (hard)`，随后 stdin broken pipe，进程退出 137。随后才收到宿主清理请求。该实例在返回初始化 `READY` 前耗尽容器进程 CPU 限额。
- 本轮对同一 A092 快照并发开启两个全新 worker，另外运行五个有时限的宿主 CPU 进程。基线 3 批 6 次均未达到识别预期，表现包括子进程退出和超时。诊断镜像实测 Node 进入帧处理前已累计约 1.13～1.28 秒进程 CPU，两个 `READY` 时累计约 1.45～1.58 秒。识别请求随后返回 `TIMEOUT`。初始镜像在真实冷启动的 HTTP 作业中也复现识别 `ENGINE_ERROR`。
- `recognition-worker/worker.mjs` 通过 QuickJS 字符串句柄传输快照，缩短每个算法的源代码编译，并仅递归冻结算法实际可见的数据。保留 guest CPU、栈、内存、输出检查和 Docker CPU `2:3` watchdog、0.5 CPU、128 MiB 内存、只读文件系统及无网络设置。已发布算法定义沿用原版本。
- `feature_engine.py` 在调用 Docker `create` 前登记临时容器名，创建失败与握手超时可走同一个清理入口。压测中证实旧路径留下两个 `Created` 测试容器，已按确切名称和镜像 ID 核实后清理。缺少 `READY` 回执归为 `TIMEOUT`。
- `nativeCatiaClient.js` 对队列等待和开始执行分别计时，保留各阶段时限并在本地轮询超时后请求取消。真实并发中后一项曾等待约 180 秒，随后又触发 CATIA 服务的 300 秒 COM 超时标记。串行 COM 调用要在返回后才能安全关闭副本和收口取消。

### 实测门禁

| 事项 | 当前状态 | 证据与边界 |
|---|---|---|
| 首次 Docker 退出定位 | VERIFIED | 已从 Docker 内核和容器时间线区分 CPU watchdog、断管与后续清理。 |
| 最终镜像的冷容器识别回放 | PARTIAL | 复用本轮真实 CATIA 回执重跑 OCCT 和融合，仍收到一次 `ENGINE_UNAVAILABLE`。另有并发提交中的新容器成功执行。 |
| 两路完整 CATIA 开发作业 | PARTIAL | 第一轮一项完整识别，另一项 CATIA 几何超时后降级。再跑时两项均遇到本机 CATIA HTTP 请求超时。启用了各自开发作业目录，同一本机 CATIA 会话仍串行。 |
| 两路识别及五个宿主 CPU 进程 | PARTIAL | 最终测试镜像 6/6 仍超时，包含 Docker create 阶段。当前压力结果不足以通过稳定性验收。 |
| CATIA 客户端回归 | VERIFIED | `cadNativeChain.test.js` 单文件 8 项通过，包含排队与执行分别计时的新用例。 |
| OCCT 完整后端复测 | PARTIAL | 收集 173 项，170 通过、3 失败、0 跳过、63 子测试通过。两份 NIST 夹具和新增的只读、创建超时清理用例均通过。 |
| 下一阶段与正式部署 | BLOCKED | 继续等待 S4.1 开发问题闭环和用户验收。 |

完整后端在正常 Windows 用户会话运行，Python 3.12.14、pytest 9.2.0、Node 24.22.3。`CAD_FEATURE_TEST_DOCKER` 为本机可信 Docker CLI，`CAD_FEATURE_TEST_IMAGE` 为本地测试镜像 `sha256:9d88e497f28145753a8407987753e0b14e67b70cb946a84f8fb936d210730690`。从 `backend/cad-analysis` 执行 `python -u -m pytest -v -p no:cacheprovider --basetemp=../target/s41-stability-occt-full -rs --tb=short`，未筛选用例，耗时 1552.59 秒，退出码 1。日志为 `backend/target/s41-stability/occt-full.log`。

| 未通过的 OCCT 用例 | 本轮证据 |
|---|---|
| `test_accepted_cutover_releases_the_retired_legacy_claims` | 本机识别进程 3202.62 毫秒后为 `TIMEOUT`，保留 `reviewRequired`。 |
| `test_async_geometry_queries_use_exact_current_model_area` | 本机识别进程 3021.41 毫秒后为 `TIMEOUT`，尚未发出面积查询。 |
| `test_a_different_snapshot_is_never_answered_from_the_cached_geometry` | 容器会话在第一份快照就返回 `ENGINE_UNAVAILABLE`，未进入第二份快照，也未确认有串用缓存。其余六项 Docker 边界测试通过。 |

两路重跑的 CATIA 服务端随后均完成了 `parse`，实测排队 294.22 秒与 329.47 秒。客户端此前已因 HTTP 超时退出，之后未提交新的几何任务。临时 HTTP 服务在本轮作业结束后关闭。稳定性门禁继续 **BLOCKED**。

CATPart 的交付路径由工艺员 Windows 终端的连接器在用户会话内调用本机 CATIA，Linux 平台调度任务并接收经校验的产物。当前只有同机开发验证能力。STEP 文件可独立进入 OCCT 路径。正式连接器与 Linux 部署未在本轮推进。

## 18. S4.1 冷启动与并发复测（2026-12-09）

基线 `a44a851`，复测仍在同机 Windows 开发环境。A092-0003 工作副本、回执、验证日志及临时工具均在本机 `backend/target/s41-recovery` 留存。

| 路径 | 复现和本次改动 |
|---|---|
| OCCT 原三项失败 | 基线定向运行中，退役特征认领与精确面积通过，快照切换仍在第一份快照返回 `TIMEOUT`。定向结果用于诊断。 |
| Worker 管道与冷启动 | 单次管道写入两条合法帧，旧 worker 只回一条。改为有界的异步收帧并等待回执写出，启动握手完成后才按需加载算法依赖。QuickJS 的原 CPU 数值应用于执行线程，Docker 的进程 watchdog 继续覆盖整个容器。 |
| Docker 硬限额 | 第一轮改动后定向运行，Docker 内核仍在 `15:19:17` 记录 `V8Worker` 触发硬限额。最终方案用一次 `docker run` 完成创建与附着，沿用临时名称清理。Node 只用一个 V8 后台线程并关闭 WASM 向高优化层重编译。Docker CPU、内存、进程限额、只读文件系统、网络隔离与原测试断言沿用原值。 |
| 本机 OCCT 识别 | 精确面积复测曾在已有一次几何查询后耗尽 3 秒墙钟限时。识别计划复用一个本机 Node 进程，每次算法调用仍创建独立 QuickJS 沙箱。保留 3 秒限时和精确面积原断言，并新增单进程断言。 |
| 并发 CATIA HTTP | 上轮两个作业在服务端均已接收，客户端退出前仍有对应 ID 的 GET 成功记录。回归覆盖 `TimeoutError` 和底层 socket 断连。客户端现在继续轮询同一 ID，每次 GET 使用原 20 秒上限和作业剩余时限中的较小值。保持原排队和执行时限。CATIA 客户端最终 10 项回归通过。 |

最终验证用 worker 镜像为 `sha256:b2f880b1ed96b3820573597b0a021b3b21c7db9c92aee8b8a61912e9eb9bb2f1`。容器冷启动指为该作业重新创建受限容器，Docker Desktop daemon 保持运行。三项实机作业均重新采集了 A092-0003 的原生模型和几何，两个采集回执均为第 1 次尝试。每个作业得到 213 个规范面和 40 条 PMI，融合状态均为 `VERIFIED`。

| 复测项 | 状态 | 最终结果 |
|---|---|---|
| 原三项 OCCT 失败 | VERIFIED | 退役特征认领、精确面积和 Docker 快照切换均在同一次全量运行中通过。 |
| 本机 worker 与清理定向回归 | VERIFIED | 18 项通过，含多帧、guest 限时、只读快照、精确查询和容器启动超时清理。 |
| CATIA HTTP 并发采集 | VERIFIED | 两个同时提交的完整作业均经串行 COM 完成 `parse`、`geometry` 和融合，状态读取未再中断链路。 |
| A092-0003 冷容器完整链路 | PARTIAL | 作业 `05cf5a02-4a85-4951-98e7-a06f6544e626` 通过融合，识别 probe 约 12.14 秒后返回 `ENGINE_ERROR`。Docker 内核记录 15:52:44 的 CPU 硬限额，容器退出 137。 |
| A092-0003 两路并发完整链路 | PARTIAL | `7e0ad571-5074-43f1-880a-8dde60150a8f` 的识别 probe 返回预期 `NO_MATCH`，约 6.68 秒。`5376995e-40f3-4de8-a5e2-ed25596f9f7f` 的 probe 约 11.98 秒后返回 `ENGINE_ERROR`。 |
| OCCT 完整后端 | VERIFIED | 174 通过、0 失败、0 跳过，63 子测试通过，耗时 609.68 秒，退出码 0。 |
| S4.1 稳定性门禁及后续阶段 | BLOCKED | A092 的冷启动及并发完整链路仍有容器失败。 |

从 `backend/cad-analysis` 使用 Python 3.12.14、pytest 9.2.0、Node 24.22.3 和 Docker Desktop Linux 29.7.2 执行 `python -u -m pytest -v -p no:cacheprovider --basetemp=../target/s41-recovery-occt-full -rs --tb=short`。Docker 和 NIST 用例全部纳入。全量、实机冷启动和并发日志分别为 `occt-full.log`、`cold-r3.log`、`parallel-r3.log`。

诊断镜像对同一 A092 快照记录了容器内进程 CPU。进入 Node 脚本约 2.07 秒，编译 QuickJS 调用后约 2.92 秒，尚未完成实际求值就退出。同步 WASM 编译变体仍无法及时返回 `READY`。另一次同镜像 `--init` 对照中进入 Node 脚本约 1.65 秒，后续仍退出。这两种诊断设置均未进入运行配置。现有 CPU 限额保留，真实 A092 的容器冷启动和并发识别尚未闭环。

本轮继续使用 Windows 用户会话内的 CATIA，Linux 生产服务和 Windows 本地连接器的跨机交接仍待后续阶段。正式环境保持未部署。

## 19. S4.1-R4 运行时稳定性专项（2026-12-09）

S4.1 稳定性门禁 **BLOCKED**，S4.2 冻结。开工参考提交 `fd987bbd03d330d0ef5d17d0d0b551be1ef9ca47`。R4 的跨进程配额、清理、原生候选和全量回归已有量化证据。原发布计划在 WASM 镜像仍有失败，原生候选仍有 A092 双进程识别和 CATPart 完整链路未通过项。保留原 `runtimeId`，候选仅在开发环境验证。[R4 专项报告](CAD双引擎V2重构阶段报告-S4.1-R4运行时稳定性专项.md)

| 验证项 | 状态 | 本轮证据 |
|---|---|---|
| WASM 新容器 A092-0003 快照回放 | BLOCKED | 诊断探针 3 通过、2 失败。失败容器均退出 137，VM 内核记录 CPU 硬限额，随后清理确认。完整发布计划与 CATPart 并发需单独验证。 |
| 收帧与预执行清理失败传播 | VERIFIED | 限制收帧和队列大小，清理失败保留审核要求。定向回归 10 项通过。跨进程配额待 R4.3 验证。 |
| 原生 QuickJS 独立验证 | IN_PROGRESS | 匹配默认 WASM 的 QuickJS 2025-09-13。在原容器限额下完成一次原生初始化，进程 CPU 约 138 毫秒，Docker 调用墙钟约 2.352 秒。协议与安全回归待验证。 |
| 六项实际发布计划回放 | BLOCKED | 使用原 runtimeId。213 个规范面、40 条 PMI，融合 `VERIFIED`。六项算法均 `TIMEOUT`，回放断言退出码 1。发现超时后 daemon 延迟创建残留容器，已按精确身份清理。 |
| 跨进程配额与延迟注册恢复 | VERIFIED | Windows、Linux 锁与持久容器记录接管通过，真实 Docker 延迟注册回归通过，并纳入原生候选 OCCT 全量。 |
| OCCT 后端全量（WASM） | BLOCKED | 184 通过、2 失败、0 跳过，63 子测试通过，946.17 秒。快照切换超时，guest 超时后容器复用未满足原断言。 |
| OCCT 后端全量（原生候选） | VERIFIED | 最新源码 190 通过、0 失败、0 跳过，63 子测试通过，722.18 秒，Docker 和 NIST 纳入同一次运行。 |
| 原生 A092-0003 冷启动与故障回归 | PARTIAL | 实际快照探针 5 次通过。非法输出和内存回归先触发 100 ms guest CPU 超时，分类门禁仍未通过。首次六算法原生回放遇到 Docker Linux 引擎离线。 |
| CATIA 服务全量 | VERIFIED | 指定工作区临时目录后 119 项通过，11.19 秒。实机完整链路单列验证。 |
| CAD 前端 Vitest | VERIFIED | 原先 138 通过、1 超时。修复 JSDOM 滚动副作用并补入降级状态回归后，最新两目录 140 项通过、0 跳过，原断言和超时保留。 |
| ESLint 与 Vite 生产构建 | VERIFIED | 均退出 0。构建记录现有大产物块提示。 |
| 原生候选运行时与容器边界 | VERIFIED | 定向 20 项通过，包含完整 8 项 Docker 用例、精确面积、快照隔离、guest 限额和原期限内清理。此项状态仅覆盖定向测试。 |
| 原生候选 A092-0003 完整 CATPart | PARTIAL | 单作业、首批双路均通过。第二批一条通过、一条在真实 CATIA 几何任务触发原 300 秒超时，降级作业保留已取得证据。同一证据的制造特征集合一致，自动编号顺序有差异。 |
| A092-0003 五批双进程识别 | PARTIAL | 十项作业完成，8 通过、2 宿主超时。第三批从 Docker 创建到 `READY` 的附着阶段出现明显延迟。 |
| Linux 跨进程配额 | VERIFIED | Alpine 容器中 3 项锁和异常退出恢复测试通过。 |
| 新版原生候选五次冷启动 | VERIFIED | 真样件快照探针 5/5，全部 Docker 退出码 0 且确认销毁，约 1.545–2.620 秒。 |
| 两路识别与五个宿主 CPU 负载 | VERIFIED | 原 A092 探针连续 3 批 6/6，五个负载进程在各批完成时仍运行，识别容器确认回收。 |
| 原发布镜像同证据完整计划 | BLOCKED | 同一份新证据及业务配置中 3 项通过预期状态、3 项失败，原 runtimeId 保留。 |
| 新版原生候选故障分类 | VERIFIED | 同一 100 ms 预算下，非法源码、非法输出、内存限制、CPU 超时和超时后复用均返回预期状态。未发现带专项标签的遗留容器。 |

## 20. S4.1-R5 稳定性收口与原生运行时认证（2026-12-09）

R5 **PARTIAL**。开工基线 `34a9f35cd772ac063a0447d2f6dadfe89dedf5e0`。原生 QuickJS 为开发资格认证目标，正式绑定保留原 `runtimeId`。S4.1 门禁 **BLOCKED**，S4.2 冻结。[R5 专项报告](CAD双引擎V2重构阶段报告-S4.1-R5稳定性收口与原生运行时认证.md)

| 范围 | 状态 | 实际证据 |
|---|---|---|
| Docker 附着对照 | VERIFIED | 同一原生镜像和 A092 六算法下，A/B 到 `READY` 分别 1.162 和 1.132 秒，均完成六项并清理。保留两段式默认。最终候选冷启动、并发和压力无附着超时。 |
| 预执行复用 | VERIFIED | 按几何快照摘要复用已执行结果，A092 从两容器九请求减为一容器六请求。 |
| CATIA 几何采集与双路完整链路 | BLOCKED | 本机 CATIA V5R20 真机 COM 已连接，A092 工作副本打开超过原 300 秒期限。没有本轮原生几何，接口缓存保持仅开发显式启用。优化同源对比、双路和两批完整 CATPart 均未取得证据。 |
| 稳定业务身份 | PARTIAL | 已复现 30 个自由曲面自动编号变化。适配层排序已实现，签名和跨版本继承保留设计及重新审核边界。 |
| 镜像资格与独立 Linux | PARTIAL | 最终候选 `sha256:66b4f51558263ea87d9cecd5672feb30c4d6e2ff69b8a7230a2749c3476d3586` 已在开发机打包并附 19 项组件 SBOM。Windows 只发现 `docker-desktop` WSL 发行版，独立 Linux 实机资格为 BLOCKED。 |
| 本机可重复构建和离线包导入 | VERIFIED | 归一化 OCI 导出的缓存和无缓存构建取得相同 manifest、镜像配置、四个层和 tar SHA-256。开发验收镜像离线导入后身份一致。 |
| A092 新容器冷启动 | VERIFIED | 探针 5/5、完整六算法计划 5/5。完整计划每次 213 个规范面、40 条 PMI、融合 `VERIFIED`，容器全部回收。 |
| A092 五批双进程离线计划 | VERIFIED | 10/10，原限额下均完成六项，每作业一个容器。沿用已封存的真实采集证据。 |
| A092 两路识别与五个宿主 CPU 进程 | VERIFIED | 原探针 6/6、完整六算法计划 2/2，五个负载进程在各批结束时仍运行。 |
| OCCT 全量（原生开发候选） | VERIFIED | 194 项、63 子测试通过，0 失败、0 跳过，516.89 秒。真实 Docker 和 NIST 用例均纳入。 |
| CATIA 服务全量 | VERIFIED | 122 项通过，0 失败、0 跳过，8.31 秒。 |
| CAD 前端全量 | VERIFIED | 23 文件、140 项通过，0 失败、0 跳过，251.51 秒。 |
| ESLint 与 Vite 生产构建 | VERIFIED | 均退出 0。Vite 36.36 秒，保留已有的大产物块提示。 |

## 21. S4 剩余业务融合（2026-12-10）

用户授权继续 S4.2 和剩余业务开发。开发基线为 `d2c37b3`。G01–G07 开发验收 **VERIFIED**，等待用户阶段确认。§20 的 CATIA 实机稳定性门禁、独立 Linux 资格及正式 runtimeId 仍单独验收。[目标与验收清单](CAD双引擎V2重构-S4剩余开发目标与验收清单.md) · [S4 阶段报告](CAD双引擎V2重构阶段报告-S4.md)

| Goal | 开发状态 | 已取得的证据 |
|---|---|---|
| G01 解析编排 | VERIFIED | 三项重解析定向通过。真实历史 A092 经开发 API 建立新作业，重建融合、语义、提示及身份；同配置六算法状态和候选数与 R5 一致。另取证 Docker 离线时的识别及归档阻断。 |
| G02 PMI 审核 | VERIFIED | 真实历史 A092 的 40 条原生 PMI 全保留，37 条有候选、3 条未解析、0 条有确认面。字段、目标、冲突、过期资料和 UI 定向通过。 |
| G03 制造数据与证据 | VERIFIED | 产物按字节、来源、父哈希和作业/attempt 绑定。已核对真实历史图和新作业身份文件，缺失/篡改反例与旧格式兼容通过。 |
| G04 审核到规划 | VERIFIED | 真实历史 A092 的回环 API 模拟审核、归档和规划投影通过。1 个特征和 1 条材料进入草案，待核 PMI 保留，实际发布路由阻断草案。重解析携带的手工零件特征重新审核。 |
| G05 Provider 接口 | VERIFIED | 17 个定向测试覆盖路径选择、注入式远端传输、来源绑定、过期租约、部分成功及重试。COM 屏蔽导入检查通过。真机远程设备仍待连接器阶段。 |
| G06 开发级总验收 | VERIFIED | A092 历史完整计划及提示消费、STEP 和旧包及多样件通过。OCCT 194 项及 63 子测试、CATIA 122 项、CAD 前端 174 项通过，均 0 失败、0 跳过。ESLint 和 Vite 均退出 0。Windows 启动与复跑的分次记录见报告。 |
| G07 后续路线 | VERIFIED | 清单已记录本地连接器、PMI、S5、S6、S7 依赖和验收，以及工序三维/工序图独立验证方案。 |



## 22. S5 加工特征融合识别与治理（2026-12-11）

S5 以现有作业和制造模型为基础，新增本地 Quiddity 影子识别、STEP 实体与规范几何交叉核对、差异复核工作台和 CATIA 提示优先复核。第一批 15 个样件中 12 个完成双引擎对照，979 个规范面经实体和几何证据核对。

2026-12-12 补验使用 Docker Desktop Linux 引擎与锁定 R5 候选镜像。8 项容器边界测试通过，封存发布计划在 15 个样件上均生成结果，14 件完成 Quiddity 对照，另 1 件 A092 单件复跑成功。G08 已接入 Quiddity 独立诊断和启停。封存版 A092 的 28 条面归属差异归并为 14 个待核面组。人工真值、厂内 AP203 第一版与 AP214 样件、真实本机智能体联调待验。独立 Linux 主机资格、正式算法发布、运行时迁移和部署沿用既有门禁。

2026-12-14 A092 厂内 AP214 及 AP203 ed2 复验通过，各 213 面完成一一映射，R5 均为 3 成功、3 无匹配。已绑定开发解析助手的两份固定合成题回复通过本机 R5、审核、版本回滚和停用测试。未向上游发送任何厂内作业数据。人工真值与实际作业提示直连本机模型待验。

2026-12-14 用户确认现阶段验收范围为厂内 CATPart 原件及 AP203（现用 Edition 2）、AP214 导出。取消 AP203 第一版补件要求。旧包 AP242 为代码生成的派生文件，后续有更高协议生产需求再扩展。

六件原件已完成实机上传、V5R20 采集及 AP214 自动导出，均通过原生融合证据校验。E008 延长几何采集预算后重传成功。Quiddity 五件在线成功，A092 以同次导出离线补验。已发布运行时的 36 次执行中有 27 次异常，保留待复核状态。详见 S5 阶段报告。

[开发目标与能力矩阵](CAD双引擎V2重构-S5开发目标与验收清单.md) · [S5 阶段报告](CAD双引擎V2重构阶段报告-S5.md) · [Quiddity POC](Quiddity加工特征影子识别POC报告.md)
