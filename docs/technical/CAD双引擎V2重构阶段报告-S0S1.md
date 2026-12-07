# CATIA 双引擎融合 V2 · S0/S1 阶段报告

> 阶段：S0（基线审计与测试准备）+ S1（业务止血与无损保留）
> 基线：`main` / `e666e7f`（未提交、未推送；未合并 main、未部署、未发布算法）
> 日期：2026-12-07
> 结论一句话：**CATPart 原生证据现在能进入查询→审核→归档→重解析→推理这一条链路（数据层已验证）；融合编排、面级映射、原生提示注入仍未开始，也不能宣称完成。**

## 1. 环境与基线事实

| 项目 | 实测 | 判定 |
|---|---|---|
| 分支 / HEAD | `main` / `e666e7f` | 改动全部未提交；未建分支，由你决定 |
| Node / npm | v22.23.4 / 10.9.9 | 可用 |
| Python（系统 / `.venv-cad`） | 3.13.14 / 3.12.14（OCP 可导入） | 两边都**没有 pytest**，后端 `backend/cad-analysis/test_*.py` 本次未执行 → BLOCKED |
| CATIA 会话 | 本次未连接 | 未做任何 COM 实机调用；下文中所有原生数值都来自仓库里既存的实机产物 `backend/target/catia-jobs/*/native-model.json`，不是新跑出来的 |
| 前端基线（开工前） | `src/api/cad`：13 文件 / 80 用例，**2 失败** | 既有缺陷 B-01，原样保留（见第 6 节） |
| 前端基线（features 目录） | `src/features/cad-analysis`：1 文件失败 | 基线自身在并行负载下偶发失败，见第 6 节 |

S0 交付物：`docs/technical/CAD双引擎V2重构执行台账.md`（AUD-01～13 逐项状态、根因、改动、回滚）。

## 2. 对照你列的 8 个问题：代码级根因

| # | 问题 | 代码证据（当前 HEAD 实码） | 根因 |
|---|---|---|---|
| 1 | CATPart 原生 PMI 数据丢失 | `localCadAnalysis.js` `execute()` 仅在 GET 时读 `native-model.json`；`result.catiaNative` 是死数据，无消费方 | 原生数据只是"挂"在结果上，没有参与任何业务判定 |
| 2 | 页面查询与审核来源不一致 | GET L357-371 造 `recognitionFolder`；`save-result` L422 与 `review` L609 只认 `CATIA_FOLDER`，CATPart 传 `null` | 三条路径各写一套"证据在哪"，只补了 GET 一处 |
| 3 | CATPart 归档缺失 | 同上，`saveCadResult` 收到 `recognition = null` → 归档无 CATIA 要求 | 同 #2 |
| 4 | 重解析原生遗失 | L508-515 `carry` 只复制 `source.CATPart` 与 `input.step`，不复制 `native-model.json`；再次执行时 `readJson` 取不到 → native 为 null | 携带作业只搬了 STEP，没搬原生证据 |
| 5 | 原生语义二次丢失 | `nativeRecognition.js`：`dimension_limit.lower/upper` 被丢弃、公差值硬拼 `mm`、`unit` 无条件 `mm`、`is_diameter` 恒 `false`、特征级引用写成"确定"、`FTA_Dimension` 缺映射→落成形位公差、材料牌号塞进 `technical_notes` 且 `material.name` 只有 `Steel` | 适配层按"能显示就行"取值，并允许默认值兜底 |
| 6 | 证据与 hash 校验 | `cadArtifactHashes()` 不登记 `native-model.json`；GET 直接读该文件且不校验 | 原生证据没有进入证据摘要 |
| 7 | 部分成功 / STEP 导出失败 | `nativeCatiaClient.js` 成功后**无条件** `copyFile(input.step)`；服务端导出失败时 `artifacts` 不含该文件 → ENOENT → 被当成 `CATIA_NATIVE_FAILED` 整体失败 | 客户端没有"部分成功"契约 |
| 8 | 已确认数据进推理的一致性 | 原生要求 `scopeType='unresolved'` 且 `featureIds=[]` → `mappingStatus='unlinked'`；材料永远进不了 `model.part.material` | 无绑定入口 + 材料无结构化映射 |

## 3. 先复现，再修（TDD 顺序）

新增/重写测试，**先在未修改代码上失败**，再实现：

| 测试文件 | 覆盖 | 修复前结果 |
|---|---|---|
| `src/api/cad/cadNativeChain.test.js`（新） | 证据入口、hash、重解析复制、STEP 导出失败、CATPart 审核→归档→推理、部分结果禁止归档 | 6 个用例全红（`cadEvidence` 不存在 + 行为错误） |
| `src/api/cad/cadNativeRequirement.test.js`（新） | 原生标注→制造要求映射 | 红 |
| `src/api/cad/nativeRecognition.test.js`（重写） | 原生字段无损映射 | 红（旧断言本身固化了缺陷） |
| `src/features/cad-analysis/RequirementReview.material.test.js`（新） | 材料牌号在审核界面可确认 | 红（材料无字段编辑器） |

> 说明：`nativeRecognition.test.js` 的旧断言把"单位默认 mm""几何关联=确定""牌号进技术说明"当作预期，属于**固化了缺陷的断言**。本次按新契约重写并在台账记录；不是为了让测试变绿而放宽标准（新断言更严）。

## 4. 实现改动

| 文件 | 改动 |
|---|---|
| `frontend/src/api/cad/cadEvidence.js`（新） | 唯一证据入口 `loadCadEvidence` + `cadEvidenceFiles` + `copyCadEvidence`；CATPart 读 `native-model.json`，CATIA_FOLDER 读识别包，STEP 返回 null |
| `localCadAnalysis.js` | ① GET/`review`/`save-result` 全部改走 `evidenceFor()`，并在读前校验原生文件 hash；② `cadArtifactHashes` 纳入 `native`，只校验档案声明过的证据（旧档案不误判）；③ 重解析 `carry` 时复制整套原生证据；④ `execute()` 区分 `FUSED` / `GEOMETRY_ONLY` / `NATIVE_ONLY` / `FAILED`，记录 `engineMode`/`completion`/`diagnostics`/`nativeEvidence`；⑤ 删除 `result.catiaNative`（单一事实来源） |
| `nativeRecognition.js` | 保留 `dimension_limit.lower/upper`（`limits`）、`tpsStatus`、`representation`、原始 `fields`、基准代号；公差值不再拼 `mm`；`unit`/`dimensionType`/`is_diameter` 未读到就是 `null`；`FTA_Dimension`→`dimension`；几何关联降为"特征级引用"；材料牌号回到 `material.grade`，`technical_notes` 只留特种检查 |
| `cadRequirements.js` | 原生标注按类型生成候选：尺寸保留公称值+上下限（无单位则不给结构化值）、粗糙度参数未知不冒充 Ra、基准只给代号、GD&T 只给读数；材料牌号生成 `{grade}` 候选；证据指向 `native-model.json` 并标注 `NATIVE_SEMANTIC`/`NATIVE_NON_SEMANTIC` |
| `nativeCatiaClient.js` | 返回 `{ native, stepExported, artifacts }`；先落原生证据再处理 STEP；单次请求 20s 超时；任务成功但无 `native-model.json` 才报错 |
| `manufacturingModel.js` | 新增 `assets.native`（独立文件摘要）、`source.nativeSha256/pmiSource/engineMode`、`acquisition` 字段；识别包资产只属于 CATIA_FOLDER |
| `RequirementReview.jsx` | 新增材料字段编辑器（牌号/标准/状态）、材料显示、原生牌号预填 |
| `CatiaAnnotations.jsx` | 尺寸显示读到的上下限；未读到 `limitsSpecified` 时不再声称"未注公差" |
| `localCadPreview.js` | STEP 导出失败时给出明确错误，不再继续跑空 STEP |

### 状态契约（本阶段确立，后续阶段沿用）

失败分支不再"整体失败、证据全丢"：

- `FUSED`：原生 + STEP 都在 → 正常解析。
- `GEOMETRY_ONLY`：原生不可用/未导出 STEP，但**独立转换器**真实产出了 STEP；诊断记 `GEOMETRY_DEGRADED`，不声称含原生语义。
- `NATIVE_ONLY`：原生成功、STEP 缺失且无可用转换器 → `status=FAILED` + `completion=PARTIAL` + `engineMode=NATIVE_ONLY`，原生证据与 hash 保留、界面可见，但禁止归档（`CAD_NOT_READY`）。
- `FAILED`：什么都没拿到。

## 5. 实测结果（全部来自实际执行）

### 5.1 单测

```
cd frontend && npx vitest run src/api/cad
Test Files  1 failed | 14 passed (15)
Tests       2 failed | 88 passed (90)      # 2 个均为既有缺陷 B-01
```

```
cd frontend && npx vitest run src/features/cad-analysis
Test Files  1 failed | 6 passed (7)
Tests       1 failed | 34 passed (35)      # StepPmiDetails 在并行负载下偶发，见 5.3
```

新增用例全部通过：
- `cadNativeChain.test.js` 6/6；
- `cadNativeRequirement.test.js` 3/3；
- `nativeRecognition.test.js` 3/3；
- `RequirementReview.material.test.js` 1/1。

```
cd frontend && npx eslint src/api/cad src/features/cad-analysis tests   → 0 问题
cd frontend && npx vite build                                          → ✓ built（仅既有 chunk 体积告警）
```

### 5.2 真实产物的量化核对（不是新实机运行，是对既存实机结果的重新映射）

对 `backend/target/catia-jobs/*/native-model.json`（21 份含原生产物的作业）逐条重映射：

| 指标 | 实测 |
|---|---|
| 标注总数 | 840 |
| 读到 `limitsSpecified=true` 且下限/上限均为数值 | 84 |
| 其中上下限被无损保留 | **84（100%）** |
| 尺寸行被强加 `mm` 单位 | **0** |
| 材料牌号丢失 | **0** |

对 `backend/target/cad-analysis/<owner>/<job>/` 两个真实 CATPart 作业目录：

| 指标 | 修复前 | 修复后 |
|---|---|---|
| 页面可见原生标注（`nativeRecognition.pmi`） | 40 | 40 |
| 审核侧可用要求（`manufacturingRequirements`） | **0** | **45**（40 标注 + 5 项全局要求） |
| 材料候选 | 无 | `{grade: "1Cr11NiW2MoV/GJB2294-1995"}`（按实机产物原样） |
| 证据摘要键 | original/step/result/model | 增加 `native`；旧作业未登记 `native` 时按兼容处理，不误判篡改 |

> 以上是**同一批历史实机产物**在新旧代码下的差异，属于可复核的回归证据；不代表本次在 CATIA 里重新跑过。

## 6. 未验证 / 阻塞（不得算完成）

1. **CATIA 实机链路（BLOCKED）**：本次环境无 CATIA 会话，`FUSED`/`NATIVE_ONLY` 的真实分支、STEP 导出失败的真实触发、COM 接口能力均未实机验证。
2. **后端 Python 单测（BLOCKED）**：无 pytest，`test_analyze.py` 等未执行。
3. **既有缺陷 B-01（未修）**：`manufacturingModel.test.js` 2 个用例失败——零值形位公差候选的显示串与录入串不一致（`cadResultSnapshot.js` 的"采用候选须保留候选原文"校验）。与本阶段 8 项无关，保持原状并记录；修它需要单独确认，避免掩盖。
4. **StepPmiDetails 偶发失败**：单独运行 2 次均 17/17 通过；在目录并行运行时失败。基线（stash 掉本次改动后）同目录运行为 **2 失败 / 33 通过**，本次为 **1 失败 / 34 通过**，因此判定为既有的负载/时序抖动，非本次引入。
5. **面级映射、候选匹配、初筛准确率**：未做（S2/S3）。原生引用目前只到设计特征级（`零件几何体/旋转体.1`），界面如实显示"特征级引用"。
6. **原生提示注入识别**：未做（S4/S5），`native-design-hints.json` 仍不产生。
7. **FTA_Dimension 映射**：实机 21 份产物中没有该类型，只有结构夹具覆盖 → 标"仅夹具验证"。
8. **三维 PMI 联动与人工改绑**：未做（S6）。
9. **旧归档兼容**：旧 CATPart 档案没有 `assets.native`，会按"未登记"跳过原生摘要校验；未改写历史档案，也未自动升级。是否补登记需你确认。

## 7. 回滚方案

改动全部在 `frontend/src/**`，未动数据库、未动服务端、未动已发布算法：

```
git checkout -- frontend/src/api/cad frontend/src/features/cad-analysis
rm frontend/src/api/cad/cadEvidence.js \
   frontend/src/api/cad/cadNativeChain.test.js \
   frontend/src/api/cad/cadNativeRequirement.test.js \
   frontend/src/features/cad-analysis/RequirementReview.material.test.js
rm -r frontend/tests/fixtures
```

回滚后行为回到 `e666e7f`：CATPart 的页面可读 40 条、审核侧 0 条、重解析丢原生、STEP 导出失败整体失败。台账与报告保留（不参与运行）。

## 8. 遗留与下一阶段建议

- S2 需要用**实机**探测：面级引用、`GetMeasurable`、`CreateReferenceFromBRepName`、FTA→面关联、导出协议差异；无环境就标 BLOCKED，不用夹具冒充。
- S1 期间发现但**故意没做**的（避免超出范围）：`cadHelper` 对原生数值的交叉引用（`catiaPmiValue` 现在因单位未知不再匹配 STEP 图形 PMI，需要 S2/S3 用真实单位后再打开）、旧归档 `SOURCE_COMPLETENESS_UNKNOWN` 的口径细化。
- B-01 建议在 S1 验收后单独修，因为它属于审核交互规则，不属于双引擎数据链。

## 9. 声明

本次未进入 S2，未改服务端 `services/catia-parser`、未改 `backend/cad-analysis`、未新增或修改任何加工特征算法、未部署、未推送、未合并 main。等待你的验收确认。
