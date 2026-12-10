# CAD 双引擎 V2 重构阶段报告 — S4

## 2026-12-10 S4 剩余业务融合

当前开发分支 `codex/cad-dual-engine-s4-review`，开工基线 `d2c37b36e99a562c3ca453846ab21cc329796bf7`。用户已授权继续 S4.2 和 S4 剩余业务开发。S4.1 CATIA 实机、独立原生 Linux 资格和正式运行时迁移继续按单独门禁管理。以下旧 S4.0 章节保留原有历史口径；当前证据和验收按本节和清单核对。[S4 目标与验收清单](CAD双引擎V2重构-S4剩余开发目标与验收清单.md)

**G01–G07 开发验收已核对，状态为 VERIFIED，交付后等待用户阶段确认。** S4.1 的新采集实机链路和独立原生 Linux 资格为 **BLOCKED**，正式运行时切换待批准，多样件制造真值覆盖仍为 **PARTIAL**。

本轮使用 Windows 开发机、Python 3.12.16、pytest 9.2.0、cadquery-ocp 7.9.3.1.1、pycatia 0.10.1、Node 24.3.0 和 Docker Desktop Linux 29.7.2。开工时工作区已有一个 STEP 移出原目录及独立识别包 ZIP。保留原工作区样件改动。验证副本从 Git 基线提取固定样件并覆盖本轮源码、测试，A092 移出的 STEP 与基线原文件 Git blob 一致。

### 已有功能与本轮接线

R5 已在 Windows Docker Desktop 的开发候选上验证相同 A092 证据的冷启动与并发。它把六项计划缩减为一容器六请求，并稳定分配 30 个自由曲面作业编号。S4 继续使用现有注册表、几何映射与提示注入顺序，保留已发布算法及作业内快照复用。[R5 验证记录](CAD双引擎V2重构阶段报告-S4.1-R5稳定性收口与原生运行时认证.md)

| Goal | 原有业务或离线实现 | 本轮变更 |
|---|---|---|
| G01 CAD 编排 | `analyze.py` 已按规范注册、融合、原生提示、加工特征识别的顺序运行；首次 CATPart 及 STEP 已登记作业。 | `localCadAnalysis.js` 重解析校验旧原件、STEP、原生和结果摘要；历史已验证采集登记到新作业并重新融合，保留明确回放来源。失败作业的新采集使用清洁目录，旧审核及已派生几何不会复制。 |
| G02 PMI 审核 | 原生字段已保留，关联及语义文件由 Python 产出，原生审核适配原先不消费文件。 | `cadNativePmiFusion.js`、`cadRequirements.js`、`nativeRecognition.js`、`cadResultSnapshot.js` 和 `RequirementReview.jsx` 接入同作业已钉住证据。候选面、确认面和未知字段独立，人工审核需要当前范围与依据，含基准要求时校验基准引用。 |
| G03 制造事实和证据 | `manufacturingModel` 已为归档和推理输入，Python 融合已有输入输出清单。 | `cadEvidence.js` 验证文件真实字节与父链，Python `pre_recognition.py` 生成与融合清单绑定的 `evidence-identity.json`。制造模型与 schema 登记资产、作业和语义摘要，兼容历史无身份文件的已验证融合。 |
| G04 审核至规划 | 申请、版本化归档和规划输入已有实际开发接口。 | `localDataPlugin.js` 的档案详情、升版、发布及规划复核登记资产。规划模型排除未确认子特征及关系，保留档案中的候选与未决项。 |
| G05 异构边界 | `nativeCatiaClient.js` 原先是同机路径映射；STEP 和旧包直接导入。 | `cadProvider.js` 统一按四种来源选择，`cadAcquisition.js` 验证语义和文件回执。远程适配仅接收任务身份、租约、文件字节和 manifest；实际 broker 和跨机终端交付待后续。 |

开发业务接口由 `localDataPlugin.js`（Node/Vite）和 Python 解析服务提供。Java 当前已有特征治理及识别计划接口，正式 CAD 作业、档案及规划业务接口等价性尚待接入验证。Python 融合以 STEP/JSON 为边界，屏蔽 Windows COM 包时可导入。

本轮另复现两个业务缺口。旧识别包完成解析时漏登记识别包及校验清单，随后归档返回 `CAD_ASSET_HASH_MISMATCH`，已统一按来源在作业成功时登记全部证据。手工零件特征曾按几何摘要匹配后原样跨作业复制，连同已确认状态和审核一并带入。修复后仅复用同已登记 STEP 字节、面证据一致的候选，用新作业内 ID 和待核状态保存来源。

### 验收范围与遗留门禁

历史实机证据回放、新采集实机证据、合成测试与模拟审核分别记录。S4 业务数据校验中的 `fusionStatus=VERIFIED` 表示融合产物的范围和来源已检查；制造正确率需要独立人工真值。当前重点是带未决项的制造事实链和开发业务验收。CATIA 打开工作副本、采集优化前后对照、双路真机、独立 Linux、正式 runtimeId 与多样件制造真值沿用独立门禁。

通过回环开发 API 读取封存 A092，融合证据和制造要求可追溯。40 条原生 PMI 中 37 条有候选、3 条未解析、0 条有确认几何。模拟审核仅确认一个明确算法来源的环槽和一条原生材料要求，版本 2 归档为草案，规划投影恰有 1 个加工特征及 1 条材料要求，40 条待核 PMI 都留在审核和归档中。实际发布路由拒绝草案，修改临时副本的关联文件后，查询和重解析均返回摘要不匹配。此举只验证数据契约。

另用单特征合成夹具走实际 HTTP 的审核、归档、发布和 `/tasks/{id}/planning-input` 路由。冻结版本包含唯一确认特征和试验材料条件，改写该合成 STEP 文件后读取规划输入返回 409。此用例验证正向发布及资产门禁，A092 仍保留其历史样件草案口径。证据为 `planning-http-contract.log`。

新作业重解析从已钉住的历史原件、STEP 与两份 CATIA 回执生成自身几何注册表、融合、语义、身份和提示。首次验证目录过长，Windows 用错误 206 拒绝创建融合目录；缩短隔离目录后校验通过，新作业融合状态为 `VERIFIED`。该次记录六项执行为 `ENGINE_UNAVAILABLE`，Docker Desktop 的 Linux API 管道当时未创建。启动后 WSL 引导失败；受控重启中 Linux daemon 一度运行，随后 Windows 以 `0xc000012d` 与分页空间错误中止。原限额保留并单独记录候选补验。

对保留的运行时不可用作业调实际业务处理程序，验证 40 条原生 PMI 仍可读取，六项执行记录均为 `ENGINE_UNAVAILABLE`，归档返回 `FEATURE_RECOGNITION_INCOMPLETE`。原生不可用及部分成功由 Provider 定向测试验证；融合的来源、父摘要、派生证据或作业不匹配时，业务按校验失败拒绝登记。证据为 `degraded-archive.log` 及当前 OCCT、CATIA、Vitest 结果。

Docker 恢复后核对了 R5 镜像 `sha256:66b4f51558263ea87d9cecd5672feb30c4d6e2ff69b8a7230a2749c3476d3586`。不同隔离配置的第一次六项均正常执行，外圆候选数为 8，较历史的 6 有变化。比较发现 `feature-definitions.json` 有七项旧分析配置不同。同一份原件、STEP、回执和加工配置的对照中，六项算法状态及候选数均与基线一致，依次得到 3 个 `SUCCESS` 和 3 个 `NO_MATCH`。208 行特征除新作业快照摘要外一致，213 个规范面、几何映射、关联和提示摘要一致。几何确认覆盖为 117/165（70.91%），余 48 个原生面保留候选。算法一致性与制造正确率分别计量，人工真值门禁仍待补验。证据为 `real-history-http-pinned-config.log`，新作业 `13a32677-fade-4cf9-a4db-a4d53f8fabf0`。

### 回归记录

| 检查 | 实际命令与结果 |
|---|---|
| OCCT 全量 | 在验证副本的 `backend/cad-analysis` 运行 `python -B -u -m pytest -v -p no:cacheprovider --basetemp=<验证目录>/pytest-occt -rs --tb=short`。使用本轮锁定的 R5 镜像。**194 项和 63 个子测试通过**，0 失败，0 跳过，511.62 秒；真实 Docker 边界、NIST、四样件几何和已有工序产物测试均执行。 |
| 原生提示消费 | `python -B -u backend/target/s4-business/hint-probe.py`。从 A092 封存原件、STEP 与两份采集回执新建快照，使用锁定候选运行隔离诊断 guest。通过 `ctx.nativeHints()` 读到 26 条冻结提示及要求几何确认的策略，原有提示没有确认面，诊断返回 `OK` 且租约释放。六项发布算法的使用策略留 S5。 |
| 真实 STEP 与旧识别包 | `node frontend/tests/manufacturing-real-samples.mjs <已核对的 Python>`。同一轮完成 A092 STEP（213 面、38 条要求）、A092 CATIA_FOLDER（213 面、47 条要求）和 A095 STEP（216 面、27 条要求），均取得草案并完成校验。旧包原始 PMI 文件改写的反例被证据门禁拒绝。首轮曾复现旧包摘要漏登记，后续一次在 180 秒流程时限内未完成，最终复验保持原期限通过。 |
| CATIA 服务全量 | 在 `services/catia-parser` 运行 `python -B -u -m pytest -q -p no:cacheprovider --basetemp=<本轮隔离目录> --tb=short tests`。首次 122 项通过；汇总复验复用临时目录受到 Windows 拒绝访问，16 项在 setup 中无法运行。新隔离目录重新执行全套后 **122 项通过**，0 失败，0 跳过，10.35 秒。 |
| 首轮 CAD 前端 | 在 `frontend` 运行 `node node_modules/vitest/vitest.mjs run src/api/cad src/features/cad-analysis --minWorkers=1 --maxWorkers=1`。173 项通过，冲突确认旧用例超出 5 秒期限，1 项失败，0 跳过。ESLint 与 Vite 构建退出 0。 |
| CAD 前端最终全量 | 原命令、原断言、原超时复跑同一 25 个文件。**174 项通过**，0 失败，0 跳过，210.73 秒。此前超时用例耗时 3.851 秒。 |
| ESLint 和 Vite 最终 | `node node_modules/eslint/bin/eslint.js src tests` 与 `node node_modules/vite/bin/vite.js build` 均退出 0。Vite 耗时 22.22 秒，保留已有的大产物块提示。 |

本机证据保留在 Git 忽略目录 `backend/target/s4-business`。实际 CAD 样件、连接器传输夹具派生文件和审核数据库副本保留在本机。

### 本轮文件

| 范围 | 文件 |
|---|---|
| Provider 与编排 | `frontend/src/api/cad/{cadAcquisition,cadProvider,nativeCatiaClient,localCadAnalysis}.js` |
| PMI 与确认 | `frontend/src/api/cad/{cadNativePmiFusion,cadRequirements,nativeRecognition,cadResultSnapshot,partGrooves}.js`，`frontend/src/features/cad-analysis/RequirementReview.jsx` |
| 融合、制造与规划 | `frontend/src/api/cad/{cadEvidence,manufacturingModel,localCadResults}.js`，`frontend/src/api/localDataPlugin.js`，`services/catia-parser/app/fusion/pre_recognition.py` |
| 测试 | `frontend/src/api/cad/{cadEvidenceIntegrity,cadNativeRequirement,cadProvider,cadReparseFusion,localCadResults,manufacturingFeatures,manufacturingModel}.test.js`，`frontend/src/features/cad-analysis/RequirementReview.material.test.js`，`frontend/tests/fixtures/cadFusion.js`，`services/catia-parser/tests/test_fusion_bundle.py` |
| 文档与契约 | 本报告、执行台账、剩余开发目标与验收清单、`manufacturing-model-v2.schema.json` |

后续依次完成工艺员 Windows 本地连接器、Linux 调度和 PMI 补充识别，再推进 S5 特征融合、S6 审核与工艺推理、S7 综合验收。已有工序三维与工序图验证入口可独立使用真实 STEP 和受控工序参数展开技术验证，结果按不同工序和版本核对。[后续目标与验收](CAD双引擎V2重构-S4剩余开发目标与验收清单.md)

---

> 分支：`refactor/cad-dual-engine-v2-s4`（基于 `refactor/cad-dual-engine-v2-s3` 的 `2480521`）
>
> 本文件随 S4.1–S4.6 逐步补充。**当前已完成 §1（S4.0）**，其余小节在对应阶段落地后填写，
> 不预写结论、不填未实测的数字。

---

## 0. 结论摘要（截至 S4.0）

| 项 | 结论 |
|---|---|
| S4.0 安全门禁 | **通过**（8 个点名问题全部修复，26 条反例先失败后通过） |
| 反例测试 | `tests/test_s40_gates.py` 26 条：修复前 **24 failed**，修复后 **全通过** |
| 映射结果稳定性 | 165 → 117 `VERIFIED` + 48 `HIGH_CONFIDENCE`，`coverage=1.0`，**mappingDigest 与 S3 完全一致**（`c19a399f…`） |
| 矛盾证据否决 | 实机否决 **4** 条"面积/位置/周长吻合但半径或位置冲突"的假 1:1，并正确改绑为 1:N |
| 映射组 | 48 个 `ONE_TO_MANY` 组，面积守恒 48/48 通过 |
| 尺寸类型确认 | **S3 的 16 条全部作废**（都建立在候选面上）→ 现在 `CONFIRMED=0`、`HYPOTHESIS=17` |
| 公差状态 | `UNREADABLE 13 / SPECIFIED 23 / NOT_SPECIFIED 1 / NOT_APPLICABLE 3`，偏差解读 4 条标 `HYPOTHESIS` |
| 确认/候选几何 | `withGeometryFaces` 37 → **0**；候选独立为 37 条 `candidateGeometryFaces` |
| 解析服务回归 | **103 passed**（原 76 + 新增 27） |

**一句话**：S4.0 把 S3 里"看起来收敛"的地方逐条拆开重验，结论是**指标要下调**——
尺寸类型 16 条确认不成立、37 条标注没有任何一条几何是已确认的。这不是退步，
是把不确定性从"错误的事实"改成"带来源的假设"。

---

## 1. S4.0 遗留问题修复记录

### 1.1 做法：先复现、再修复

新建 `services/catia-parser/tests/test_s40_gates.py`，按审查意见逐条写**期望行为**，
在改代码之前先运行，确认全部失败：

```
cd services/catia-parser && ../../.venv-cad/Scripts/python.exe -m pytest tests/test_s40_gates.py -q
24 failed in 0.80s
```

失败项覆盖：半径冲突仍判 VERIFIED、轴线正交仍判 VERIFIED、坐标系未验证仍用位置绑定、
半径不一致的"拼接"仍算覆盖、N:1 写入已确认字段、候选面确认尺寸类型、"读不到"当"未注"、
确认/候选几何混用、人工确认零校验。

### 1.2 逐项修复与证据

| # | 审查意见 | 修复前（反例证实） | 修复后 | 证据 |
|---|---|---|---|---|
| 1 | 1:1 缺矛盾证据否决 | 半径 5 vs 6、面积+形心+周长一致 → `VERIFIED` 并绑定 | 新增 `contradictions()`：`PERIMETER/RADIUS/DIRECTION/AXIS_DIRECTION/POSITION` 任一明确不一致 → **一票否决**，最高 `CANDIDATE`，并把冲突项写进 `contradictions` | `test_one_to_one_is_vetoed_by_conflicting_radius` / `…_conflicting_axis_direction`；实机否决 4 条 |
| 2 | 1:N 证据不足 | 只看面积和 + 邻接；坐标系未验证也照样用形心确认；多解取第一个 | 新增 `_surface_agree()`（半径/轴线方向/轴线共线/法向）；位置证据加坐标系门禁（`positionOk=None` 表示未参与）；多组等价 → `AMBIGUOUS`；三片以上标 `splitLimit.exceeded` | `test_one_to_many_without_verified_frame_must_not_bind` / `…_requires_surface_consistency` / `…_multiple_equal_combinations_are_ambiguous` |
| 3 | N:1 契约 | `CANDIDATE` 也写 `geometryIds`，无组结构 | `_many_to_one_pass()` 只写 `candidateGeometryIds` + `candidateRelation`；新增 `groups[]`（组内 `areaCheck`/`claimCheck`）；冲突行 `geometryIds` 清空 + `consumable=false`；`audit` 新增 `INVALID_BINDING`、`GROUP_CONSERVATION` | `test_many_to_one_candidate_does_not_write_confirmed_geometry` / `…_groups_carry_area_conservation` / `…_conflict_rows_are_not_consumable_as_located`；实机 48 组守恒全过 |
| 4 | 尺寸类型过度确认 | 候选面当同级证据 → 16 条 `CONFIRMED_BY_GEOMETRY` | 证据分级 `NATIVE_TEXT / VERIFIED_GEOMETRY / MANUAL_CONFIRMATION / CANDIDATE_INFERENCE`；只有前三类可确认，候选推断降 `HYPOTHESIS` 并标 `evidenceStatus` | `test_dimension_type_is_not_confirmed_from_candidate_faces`（4 种状态参数化）+ `…_confirmed_by_native_text_only`；实机 16 → 0 |
| 5 | 公差不可读≠未注 | 只有 `SPECIFIED/NOT_SPECIFIED`；比例推断写成事实 | 五态 `SPECIFIED / NOT_SPECIFIED / UNREADABLE / REPRESENTATION_UNKNOWN / CONFLICT`；`representationStatus` 区分 `CONFIRMED_BY_INTERFACE` 与 `HYPOTHESIS`；新增 `PARTIAL_FAILED`（同批有行读到、本行没读到） | `test_tolerance_unreadable_…` / `…_not_specified_when_interface_succeeded_without_limits` / `…_read_limitation_is_flagged_when_others_read_ok` / `…_ratio_based_deviation_is_only_a_hypothesis` |
| 6 | 确认/候选几何混用 | 候选并集当 `geometryFaces`（37/40 标注"已定位"） | `confirmedGeometryIds` 与 `candidateGeometryIds` 全程分离；实体分 `geometryFaces` / `candidateGeometryFaces` | `test_pmi_confirmed_and_candidate_geometry_are_separated` / `…_row_exposes_both_id_sets`；实机 37 → 0 |
| 7 | 人工确认零校验 | 空审核人、空依据、不存在的面都照收 | `validate_manual_input()`：几何身份格式 `S001-F######`、是否属本作业注册表、重复面、审核人/依据非空、`CONFLICT` 需显式承认、`scopeKey` 匹配、能力 `cad.geometry.confirm`；不通过抛 `ValueError`；`algorithmVerdict` 保留 | 5 条人工确认反例（未知几何/空审核/冲突未承认/留痕/权限） |
| 8 | 反例测试与重跑 | — | 26 条反例 + 实机四步重跑 + 全量回归 | 见 §1.3、§1.4 |

### 1.3 反例测试清单（26 条）

- 1:1 否决：半径冲突、轴线正交（2）
- 1:N：坐标系未验证不得绑定、支撑曲面不一致不得绑定、多等价组合判 AMBIGUOUS（3）
- N:1 与组：候选不写确认字段、组面积守恒、冲突不可消费（3）
- 尺寸类型：4 种关联状态参数化 + 原生文本确认（5）
- 公差五态：读不到、未注、读取能力限制、比例假设、接口确证（5）
- PMI 几何：确认/候选分离、行级双集合（2）
- 人工确认：未知几何、空审核、冲突未承认、留痕、权限、候选集外（6）

### 1.4 实机重跑（A092-0003 活塞杆，CATIA V5R20）

命令与 S3 相同，产物前缀 `s40-`：

| 步骤 | 结果 |
|---|---|
| 映射 `s40-geometry-mappings.json` | 165 面 → 117 `VERIFIED` + 48 `HIGH_CONFIDENCE`；`coverage=1.0`、`verifiedRate=0.7091`、`conflict=0`、`consumableNativeFaces=165`；**否决 4 条**、`splitLimitExceeded=0`；`audit.passed=true`（8 项检查全绿，含新增 `INVALID_BINDING` / `GROUP_CONSERVATION`）；48 个组面积守恒全过；`digest=c19a399f…` **与 S3 一致** |
| 关联 `s40-pmi-associations.json` | 40 条：候选 37、无目标 3、`VERIFIED=0`、`CANDIDATE=37`；每条都带 `confirmedGeometryIds=[]` 与独立 `candidateGeometryIds` |
| 语义 `s40-semantic-model.json` | 40 实体；尺寸 17：**确认 0**、假设 17（`CANDIDATE_INFERENCE` 16 + `MIXED` 1）；公差 `UNREADABLE 13 / SPECIFIED 23 / NOT_SPECIFIED 1 / NOT_APPLICABLE 3`；偏差解读 4 条 `HYPOTHESIS`；`withGeometryFaces=0`、`withCandidateGeometryFaces=37`；`MISSING_DATUM=0` |
| 身份 `s40-evidence-identity.json` | `rulesVersion=s4.0-r1`、`identity.ok=true`、`semantic.digest=029e535f…`、`mappingDigest=c19a399f…`（映射未漂移） |
| 全量回归 | `pytest tests/ -q` → **103 passed** |

### 1.5 对 S3 结论的两处修正（写进台账，后续不得沿用旧说法）

1. **"尺寸类型 16/17 已确认"作废**：这 16 条的证据全部来自"尚未确认的候选面"，
   按新规则属 `HYPOTHESIS`。真实数字是**确认 0、假设 17**。
   要重新拿到确认，必须先把对应标注的几何归属确认下来（人工或更强证据）。
2. **"37 条标注已定位到几何面"作废**：那是候选并集。现在 `geometryFaces=0`、
   `candidateGeometryFaces=37`。覆盖率只能表述为"37 条有候选"，不能表述为"已定位"。

### 1.6 边界与未做

- 三片以上拆分组合**未实现**，只保留 `splitLimit.exceeded` 标记（实机为 0，说明本样件不需要）。
- 鉴权层不在本服务内：`permissions` 由调用方注入，未注入时只留痕不授权（S4.3 接入时补）。
- 公差 `REPRESENTATION_UNKNOWN` 分支已实现但实机未触发（没有"有数值但两种解读都不成立"的样本）。

---

## 2. 正式编排架构及模块职责

> 待 S4.1 实施后填写。

## 3. 几何提取与特征识别拆分设计

> 待 S4.2 实施后填写。

## 4. 实际业务调用顺序及运行日志

> 待 S4.3/S4.6 实施后填写。

## 5. 原生提示注入与消费证据

> 待 S4.4 实施后填写。

## 6. 统一制造模型字段与来源映射

> 待 S4.5 实施后填写。

## 7. 状态机及失败降级策略

> 待 S4.1/S4.5 实施后填写。

## 8. 证据完整性与身份校验

> 待 S4.5 实施后填写。

## 9. 查询、审核、归档、重解析及规划输入验证

> 待 S4.6 实施后填写。

## 10. 多样件回归及准确率统计口径

> 待 S4.6 实施后填写。当前只有 1 个样件，**准确率不可计算**，只能报一致性与链路验证。

## 11. 性能测试及剩余问题

> 待 S4.6 实施后填写。

## 12. S5 加工特征融合识别的接口基础

> 待 S4.4/S4.6 实施后填写。

---

## 附录 A：S4.0 改动文件

| 文件 | 改动 |
|---|---|
| `services/catia-parser/app/fusion/geometry_mapping.py` | 矛盾证据否决、1:N 支撑曲面与坐标系门禁、多解 AMBIGUOUS、映射组、N:1 契约、`consumable`、人工确认校验、audit 新增两项 |
| `services/catia-parser/app/fusion/pmi_association.py` | 确认/候选几何分离、`_finalize` 补双集合、`confirm` 校验 |
| `services/catia-parser/app/semantics/rules.py` | 证据分级、尺寸类型降级、公差五态、`representationStatus`、`⌀` 符号、规则版本 `v2.1` |
| `services/catia-parser/app/semantics/builder.py` | `tolerance_read_state`（含 `PARTIAL_FAILED`）、尺寸目标证据级别、几何身份分离、摘要新增计数 |
| `services/catia-parser/app/fusion/identity.py` | `SEMANTIC_RULES_VERSION = s4.0-r1` |
| `services/catia-parser/tests/test_s40_gates.py` | 新增 26 条反例 |
| `services/catia-parser/tests/test_semantics_rules.py` | 一条用例按新契约补证据级别，并新增"无标记目标按候选处理" |

## 附录 B：S4.0 复现命令

```bash
cd services/catia-parser && ../../.venv-cad/Scripts/python.exe -m pytest tests/ -q     # 103 passed

D=../../backend/target/s3-probe/2026-12-08
python -m app.fusion.geometry_mapping --native $D/native-geometry.json \
       --geometry $D/job-occt/geometry-context.json --out $D/s40-geometry-mappings.json
python -m app.fusion.pmi_association --model $D/native-parse/native-model.json \
       --native $D/native-geometry.json --mapping $D/s40-geometry-mappings.json \
       --out $D/s40-pmi-associations.json
python -m app.semantics.builder --model $D/native-parse/native-model.json \
       --associations $D/s40-pmi-associations.json --out $D/s40-semantic-model.json
python -m app.fusion.identity --model $D/native-parse/native-model.json \
       --semantic $D/s40-semantic-model.json --mapping $D/s40-geometry-mappings.json \
       --out $D/s40-evidence-identity.json
```
