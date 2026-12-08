# CAD 双引擎 V2 重构阶段报告 — S4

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
