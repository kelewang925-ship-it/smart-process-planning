# CAD 双引擎融合 V2 重构执行台账

> 用途：记录 AUD-01～AUD-13 的处理进度、改动文件、实际测试证据与遗留问题。
> 每次开始新的开发任务前必须先读本文件，恢复当前重构进度，避免重复开发。
> 基线：S0/S1 为 `main` / `e666e7f`；S1.1 + S2 的审查基线为 `main` / `d9779a6`（本次改动仍未提交）
> 工作区：`D:/projectCode/smart-process-planning`
> 状态取值：NOT_STARTED / IN_PROGRESS / BLOCKED / PARTIAL / VERIFIED
> 最近更新：2026-12-08（S1.1 补充修复 + S2 实机探测，报告见 `CAD双引擎V2重构阶段报告-S1补充验收-S2.md`）

## 1. 环境与基线事实（S0 起，S2 更新）

| 项目 | 实测结果 | 说明 |
|---|---|---|
| 分支 / HEAD | `main` / `d9779a6`（S1.1 起） | 未创建重构分支；改动保持未提交，合并与推送由用户决定 |
| Node / npm | v22.23.4 / 10.9.9 | 前端为 Vitest 环境 |
| Python（系统） | 3.13.14 | 无 pytest，**不作为后端测试入口** |
| Python（CAD venv） | `.venv-cad` 3.12.14，OCP 可导入，**pytest 9.2.0 已装** | 后端全量可执行（141 passed / 27 skipped） |
| 前端依赖 | `frontend/node_modules` 已安装 | `npx vitest run` 可执行 |
| 后端单测基线 | **已解除 BLOCKED**：`backend/cad-analysis` 141 passed, 27 skipped, 54 subtests passed（354.36s） | S1.1-6 补齐 pytest 后执行 |
| 前端 CAD 单测基线 | **16 文件 / 99 用例全通过**（含 B-01 两个原失败用例） | 见第 4 节 |
| CATIA 实机 | **已实测**：CATIA V5R20，`CNEXT.exe 5.20.0.9268`，`Release=20`，COM CLSID `{87fd6f40-e252-11d5-8040-0010b5fa1031}` | S2 探测 + 实机业务链路均在 2026-12-08 本机执行 |
| 实机样件 | `backend/target/s2-probe/2026-12-07/workcopy-A092-0003.CATPart`（2,008,659 B / sha256 `b6a6e1c6…41b44`） | 只读工作副本，原件未被修改 |
| 既有原生样本 | `backend/target/catia-jobs/*/native-model.json` 28 份（同一 A092-0003 多次运行） | 只读引用；未修改、未上传 |

## 2. AUD 问题台账

状态说明：S1 = 业务止血与无损保留阶段。

| 编号 | 问题 | 当前阶段 | 状态 | 涉及文件 | 处理摘要 |
|---|---|---|---|---|---|
| AUD-01 | 离线融合模块未进入上传主链路 | S1 部分（完整编排在 S4） | PARTIAL | `localCadAnalysis.js` | 原生证据已统一进入查询/审核/归档/重解析；matcher/fuse/hints 仍未进主链路（S4） |
| AUD-02 | 213/213 误称跨引擎映射，序号对齐不安全 | S3 | NOT_STARTED | `fusion/step_faces.py` | 本阶段不动 |
| AUD-03 | 接口限制结论过早 | S2 完成 | VERIFIED | `s2_probe.py`（新增，正式探测脚本） | 2026-12-08 实机重测 277 条探测（188 ok / 89 fail），三路对照；能力矩阵与真实限制见报告 §4–§8、§11。结论：面可选中/可测/可签名，`CreateReferenceFromBRepName` 全失败，STEP 仅 AP203 无 PMI |
| AUD-04 | PMI 候选匹配规则可能错绑 | S3 | NOT_STARTED | `fusion/matcher.py` | 不在 S1 引入；S2 已给出签名/特征链依据（报告 §12） |
| AUD-05 | 原生语义在 JS 适配层二次丢失 | S1 完成（S3 补规则矩阵） | PARTIAL | `nativeRecognition.js`、`cadRequirements.js`、`CatiaAnnotations.jsx` | 保留上下限、语义/非语义状态、原始字段、材质牌号；不再伪造单位与直径、面级"确定"。S2 实测补充：粗糙度参数名/单位、尺寸类别、PMI 位置在 R20 上无接口 |
| AUD-06 | 查询、审核、归档、重解析使用不同数据来源 | S1 完成（跨作业映射 S3） | PARTIAL | `localCadAnalysis.js`、新增 `cadEvidence.js` | 新增单一证据入口，GET/review/snapshot/save/重解析同源；S1.1 补强：证据校验按"是否登记"判定，删除/篡改/损坏全覆盖，重解析先校验后复制（`localCadAnalysis.js` L138/L156/L173/L572/L634） |
| AUD-07 | 两套"统一数据包"形成独立事实来源 | S1 兼容层（转正 S4） | PARTIAL | `manufacturingModel.js` | 原生包作为证据，manufacturingModel 仍是唯一权威；新增原生资产与来源字段；S1.1 增 `source.fusionStatus/dataReadiness` |
| AUD-08 | 制造语义与交叉校验规则不严谨 | S1 极小部分（单位/基准不伪造），规则矩阵 S3 | PARTIAL | `nativeRecognition.js` | 不再默认 mm、不再默认 Ra；GD&T 基准矩阵未做（S3）。S2 实测：公差带/材料条件可读，基准只到字母 |
| AUD-09 | 原生提示未真正参与识别 | S4/S5 | NOT_STARTED | `analyze.py`、`native_hints.py` | 未生成 `native-design-hints.json` |
| AUD-10 | 三维 PMI 与制造要求联动不足 | S6 | NOT_STARTED | `CatiaAnnotations.jsx`、`CadAnalysisPage.jsx` | S2 实测：R20 无 PMI 位置/引线/视图接口，三维联动只能做"列表↔面"间接联动 |
| AUD-11 | 部分成功、降级与超时契约不一致 | S1 完成（队列/取消 S7） | PARTIAL | `nativeCatiaClient.js`、`localCadAnalysis.js` | 区分 `DUAL_SOURCE`/`GEOMETRY_ONLY`/`NATIVE_ONLY`/`FAILED`；STEP 失败不再丢原生；请求级超时。**S2 实测新增**：服务端 `timeoutSec` 不打断进行中的 COM 调用，模态框阻塞时 `cancel` 无效（需 S7 处理） |
| AUD-12 | 验收目标偏离实际制造正确性 | S1 完成测试层；实机 E2E 已补 | PARTIAL | 新增测试文件 + `frontend/tests/e2e/cad-s2-e2e.mjs` | 链路级单测 + 实机全链路回归（上传→采集→STEP→OCCT→查询→确认→归档→规划输入→重解析） |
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

## 6. 改动记录与实测（按文件/命令）

### 6.1 测试命令与实际结果

| 命令 | 结果 |
|---|---|
| `cd frontend && npx vitest run src/api/cad` | **16 文件 / 99 用例全通过**（B-01 两个原失败用例已修） |
| `cd frontend && npx vitest run src/features/cad-analysis` | **7 文件 / 35 用例全通过**（在与后端 pytest 并发占满 CPU 的情况下也通过，S0/S1 记录的 StepPmiDetails 抖动本轮未复现） |
| `cd frontend && npx eslint src/api/cad src/features/cad-analysis tests` | 0 问题 |
| `cd frontend && npx vite build` | 成功（53.68s，仅既有 chunk > 500 kB 告警） |
| `cd backend/cad-analysis && .venv-cad python -m pytest -q` | **141 passed, 27 skipped, 54 subtests passed**（354.36s） |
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

## 7. 未验证 / 阻塞清单

| # | 项目 | 状态 |
|---|---|---|
| 1 | CATIA 实机链路（双源、部分成功、真实触发） | **已解除 BLOCKED**：2026-12-08 实机跑通（见第 5.2 节） |
| 2 | 后端 Python 单测 | **已解除 BLOCKED**：141 passed / 27 skipped |
| 3 | B-01 两个既有失败用例 | **已修复**（根因修复，未删断言） |
| 4 | StepPmiDetails 偶发失败 | 本轮未复现（并发负载下仍全通过） |
| 5 | 面级映射、候选匹配、绑定准确率 | NOT_STARTED（S3）；S2 已给出签名依据与限制 |
| 6 | 原生提示注入 | NOT_STARTED（S4/S5） |
| 7 | 三维 PMI 联动与人工改绑 | NOT_STARTED（S6）；R20 无位置/引线接口，需改方案 |
| 8 | `FTA_Dimension` 映射 | 实机 40 条标注中无该类型，仅夹具覆盖 |
| 9 | AP242 导出与 PMI 保留 | 未验证（仅确认 AP203 无 PMI），需 CATIA 侧协议/许可入口，不做推断 |
| 10 | 许可证前置条件 | 已实测会阻塞；需写入部署检查项 |
| 11 | 服务端超时/取消语义 | 实测 `timeoutSec` 不打断进行中的 COM 调用，`cancel` 无效 → S7 |
| 12 | 原生证据整文件 hash 不稳定 | 已定位（时间戳 + 草图约束顺序），S3 改语义摘要 |
| 13 | 跨零件同名标注身份 | `nativeId` 只到"标注集/标注名"，需零件指纹（S3） |
| 14 | 多体零件 / 五轴样本 | 本次仅单几何体；不扩样件，留 S3 补样本 |
| 15 | 旧归档原生摘要补登记 | 未自动执行，等确认 |

## 8. 回滚方案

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

进入 S3 前必须遵守的门禁：

1. **不得假设存在面级引用回建能力**：`CreateReferenceFromBRepName` 在 R20 上对三种书写形式全部失败，S3 的映射必须建立在"签名比对"上（主键 `SelectedElement.Reference.Name`，佐证：面类型/`GeometryName`/面积/周长/圆柱半径、引用名中的特征链）。
2. **不得把 STEP 当语义来源**：R20 导出只有 AP203，PMI 实体计数全为 0；融合应定义为"原生语义 + OCCT 几何绑定"。
3. **不得用整文件 sha256 判证据未变**：`native-model.json` 每次采集都会变（`generatedAt`、作业路径、草图约束顺序），S3 需要语义摘要。
4. **不可靠候选不得标 VERIFIED**：R20 读不到尺寸类别/单位/PMI 位置，PMI→面只能收敛到"同一特征下的候选集"。
5. **不得改已发布加工特征算法**，不得未经授权发布或合并 `main`。
6. S1.1 + S2 的报告需经用户验收确认后，才可进入 S3。
