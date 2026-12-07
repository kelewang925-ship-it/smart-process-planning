# CAD 双引擎融合 V2 重构执行台账

> 用途：记录 AUD-01～AUD-13 的处理进度、改动文件、实际测试证据与遗留问题。
> 每次开始新的开发任务前必须先读本文件，恢复当前重构进度，避免重复开发。
> 基线：`main` / `e666e7f`（审计文档基线为 `b2b55ed`，本次开工已拉到 `e666e7f`，两者差异仅新增一份 CATIA 文档）
> 工作区：`D:/projectCode/smart-process-planning`
> 状态取值：NOT_STARTED / IN_PROGRESS / BLOCKED / PARTIAL / VERIFIED

## 1. 环境与基线事实（S0 实测）

| 项目 | 实测结果 | 说明 |
|---|---|---|
| 分支 / HEAD | `main` / `e666e7f` | 未创建重构分支；改动保持未提交，合并与推送由用户决定 |
| Node / npm | v22.23.4 / 10.9.9 | 前端为 Vitest 环境 |
| Python（系统） | 3.13.14 | 无 pytest |
| Python（CAD venv） | `.venv-cad` 3.12.14，OCP 可导入 | 无 pytest 模块 |
| 前端依赖 | `frontend/node_modules` 已安装 | `npx vitest run` 可执行 |
| 后端单测基线 | **BLOCKED**：环境无 pytest，`backend/cad-analysis/test_*.py` 本次未执行 | 未安装依赖，按约束不自动升级/安装 |
| 前端 CAD 单测基线 | 13 文件 / 80 用例：77 通过、2 失败（基线失败，见 B-01） | 见第 4 节 |
| CATIA 实机 | 本次开发环境未连接 CATIA 会话，未做任何 COM 实机调用 | 所有原生字段结论均来自仓库内既存 `native-model.json` 产物，不是新的实机验证 |
| 既有原生样本 | `backend/target/catia-jobs/*/native-model.json` 28 份（同一 A092-0003 多次运行） | 只读引用；未修改、未上传 |

## 2. AUD 问题台账

状态说明：S1 = 业务止血与无损保留阶段。

| 编号 | 问题 | 当前阶段 | 状态 | 涉及文件 | 处理摘要 |
|---|---|---|---|---|---|
| AUD-01 | 离线融合模块未进入上传主链路 | S1 部分（完整编排在 S4） | PARTIAL | `localCadAnalysis.js` | 原生证据已统一进入查询/审核/归档/重解析；matcher/fuse/hints 仍未进主链路（S4） |
| AUD-02 | 213/213 误称跨引擎映射，序号对齐不安全 | S3 | NOT_STARTED | `fusion/step_faces.py` | 本阶段不动 |
| AUD-03 | 接口限制结论过早 | S2 | NOT_STARTED | `probe.py`、`capability.py` | 需实机探测，当前 BLOCKED（无 CATIA 会话） |
| AUD-04 | PMI 候选匹配规则可能错绑 | S3 | NOT_STARTED | `fusion/matcher.py` | 不在 S1 引入 |
| AUD-05 | 原生语义在 JS 适配层二次丢失 | S1 完成（S3 补规则矩阵） | PARTIAL | `nativeRecognition.js`、`cadRequirements.js`、`CatiaAnnotations.jsx` | 保留上下限、语义/非语义状态、原始字段、材质牌号；不再伪造单位与直径、面级"确定" |
| AUD-06 | 查询、审核、归档、重解析使用不同数据来源 | S1 完成（跨作业映射 S3） | PARTIAL | `localCadAnalysis.js`、新增 `cadEvidence.js` | 新增单一证据入口，GET/review/snapshot/save/重解析同源；原生文件纳入 hash |
| AUD-07 | 两套"统一数据包"形成独立事实来源 | S1 兼容层（转正 S4） | PARTIAL | `manufacturingModel.js` | 原生包作为证据，manufacturingModel 仍是唯一权威；新增原生资产与来源字段 |
| AUD-08 | 制造语义与交叉校验规则不严谨 | S1 极小部分（单位/基准不伪造），规则矩阵 S3 | PARTIAL | `nativeRecognition.js` | 不再默认 mm、不再默认 Ra；GD&T 基准矩阵未做（S3） |
| AUD-09 | 原生提示未真正参与识别 | S4/S5 | NOT_STARTED | `analyze.py`、`native_hints.py` | 未生成 `native-design-hints.json` |
| AUD-10 | 三维 PMI 与制造要求联动不足 | S6 | NOT_STARTED | `CatiaAnnotations.jsx`、`CadAnalysisPage.jsx` | — |
| AUD-11 | 部分成功、降级与超时契约不一致 | S1 完成（队列/取消 S7） | PARTIAL | `nativeCatiaClient.js`、`localCadAnalysis.js` | 区分 FUSED / GEOMETRY_ONLY / NATIVE_ONLY / FAILED；STEP 失败不再丢原生；请求级超时 |
| AUD-12 | 验收目标偏离实际制造正确性 | S1（测试层） | PARTIAL | 新增测试文件 | 新增链路级单测；未替代真实 E2E |
| AUD-13 | 正式环境运行边界未闭合 | S7 | NOT_STARTED | — | 未部署、未验证 |

## 3. 逐项：证据 / 根因 / 方案 / 实际完成 / 测试 / 遗留 / 回滚

### AUD-01 离线融合未进主链路（PARTIAL）

- 证据（当前 HEAD 实码）：`frontend/src/api/cad/localCadAnalysis.js` `execute()` L162-L247：CATPart 只调用 8710 取 `native-model.json` + `input.step`，随后 `runPython` 完成 OCCT/识别，最后把 native 挂到 `result.catiaNative`（L224-236）。全链路无 `matcher`/`unified_package`/`native-design-hints.json` 调用；`analyze.py` `read_native_hints()` 只是可选读取，主链路不产出。
- 根因：融合能力停留在离线 CLI；编排入口缺失。
- S1 实际完成：不新增融合编排（属 S4）；先把原生证据接入统一入口，使"是否读到原生""原生进入了哪一步"可追溯。
- 遗留：S4 建编排入口；S5 提示注入。

### AUD-05 原生语义二次丢失（IN_PROGRESS→本次修复）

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
| B-01 | `manufacturingModel.test.js` 2 个用例失败：`采用候选时须保留候选原文` | `cd frontend && npx vitest run src/api/cad` | 保留原状，记为基线；根因是零值形位公差候选显示串与人工录入串不一致（`cadResultSnapshot.js` L74），与本阶段 8 项无关，未修 |

> 前端基线：`Test Files 1 failed | 12 passed (13)`，`Tests 2 failed | 78 passed (80)`。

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

## 6. 改动记录与实测（按文件/命令）

### 6.1 测试命令与实际结果

| 命令 | 结果 |
|---|---|
| `cd frontend && npx vitest run src/api/cad` | 15 文件 / 90 用例：**88 通过、2 失败**（均为既有缺陷 B-01） |
| `cd frontend && npx vitest run src/features/cad-analysis` | 7 文件 / 35 用例：**34 通过、1 失败**（StepPmiDetails 并行负载下偶发；单独运行 17/17 通过） |
| `cd frontend && npx eslint src/api/cad src/features/cad-analysis tests` | 0 问题 |
| `cd frontend && npx vite build` | 成功（仅既有 chunk 体积告警） |
| `backend/cad-analysis` pytest | **BLOCKED**：环境无 pytest |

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

1. CATIA 实机分支（FUSED / NATIVE_ONLY / STEP 导出失败真实触发）——**BLOCKED**（本次环境无 CATIA 会话）。
2. 后端 Python 单测——**BLOCKED**（无 pytest，未安装依赖）。
3. B-01 两个既有失败用例——**未修**，与本阶段 8 项无关，待确认后单独处理。
4. StepPmiDetails 偶发失败——已用基线对照证明为并行负载抖动（基线同目录 2 失败 / 33 通过）。
5. 面级引用、候选匹配、自动绑定准确率、原生提示注入、三维 PMI 联动——**NOT_STARTED**（S2/S3/S4/S5/S6）。
6. `FTA_Dimension` 映射——仅脱敏结构夹具覆盖，实机 21 份产物无此类型。
7. 旧归档原生摘要补登记——未自动执行，等确认。

## 8. 回滚方案

改动仅位于 `frontend/src/**` 与新增测试/夹具，未动数据库、服务端与已发布算法：

```
git checkout -- frontend/src/api/cad frontend/src/features/cad-analysis
rm frontend/src/api/cad/cadEvidence.js frontend/src/api/cad/cadNativeChain.test.js \
   frontend/src/api/cad/cadNativeRequirement.test.js \
   frontend/src/features/cad-analysis/RequirementReview.material.test.js
rm -r frontend/tests/fixtures
```

回滚后回到 `e666e7f` 行为（CATPart 审核侧 0 条、重解析丢原生、STEP 失败整体失败）。台账与阶段报告保留。

## 9. 下一阶段（S2）工作内容与门禁

1. 在具备 CATIA V5R20 授权的 Windows 会话里，用工作副本跑能力矩阵：裸 COM / VBA-CATScript / pycatia 三路对照；先验证"已知面可选、可引用、可测量"，再验证 FTA 标注能否追到这些引用。
2. 记录每次调用的调用对象、参数、返回、HRESULT/异常、授权状态、样件 hash；区分"未测试 / 调用失败 / 接口不存在 / 许可证不足 / 源模型缺失 / 可用"。
3. 产出实测能力矩阵与降级说明；无环境则整项 BLOCKED，不得用夹具或旧结论冒充。
4. 门禁：S1 的报告经用户确认；S2 不得改动已发布加工特征算法，不得未经授权发布。
