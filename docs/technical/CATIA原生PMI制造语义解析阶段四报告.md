# CATIA 原生 PMI 制造语义解析（阶段四）报告

**日期**：2026-12-07
**样件**：`CATPart/A092-0003huosaigan.CATPart`（A092-0003 活塞杆）
**环境**：CATIA V5R20（`release=20`）、pycatia 0.10.1、`.venv-cad`
**结论**：**通过**。40 条原始 FTA 标注全部映射为统一制造语义实体；34 条有数值、23 条有明确公差语义、1 个基准体系落地；面级配对结果并入后 10 条唯一绑定面、30 条保持歧义候选，未编造缺失信息。

---

## 一、对话原文的要求

《升级 CATIA 解析方案》阶段四：

> 原生 PMI 制造语义解析：重点处理尺寸公差、形位公差、基准、粗糙度及其几何关联。

同一份方案给出的语义字段要求：

| 解析内容 | 接口 | 优先级 | 本阶段状态 |
|---|---|---|---|
| 形位公差 | ToleranceZone | P0 | ✅ 7 条类型+数值+公差带 |
| 基准及基准体系 | DatumSimple / ReferenceFrame | P0 | ✅ 基准 A + 参考框架 |
| 尺寸及尺寸公差 | FTA / DimensionLimit | P0 | ✅ 17 条尺寸，4 条有上下偏差 |
| 表面粗糙度 | Roughness | P0 | ✅ 10 条参数值（Ra 槽位） |
| 几何关联 | GetSurfaces + OCCT 面签名 | P0 | ✅ 10 条唯一绑定 + 30 条候选保留 |
| 语义拒绝伪造 | — | — | ✅ 未测出的一律 NOT_SPECIFIED / null |

---

## 二、为什么要单独加一层语义层

阶段一已经能通过 `extract_pmi()` 读到 40 条标注的原始字段，但这些字段**不是下游能直接用的制造语义**：

- 类型名是 CATIA 私有枚举，如 `FTA_Concentricity`、`FTA_CircularRunOut`；
- 公差带是中文枚举，如 `圆柱定义包络体`、`直平面带定义曲面`；
- 尺寸值藏在 `dimension_limit.nominalValue` 里，上下偏差走另一个 VBA 桥；
- 粗糙度只有三个文本槽位，没有参数名；
- 标注挂在哪个面上，R20 只给到 `旋转体.1/面` 特征级 label。

阶段四新增 `app/extractors/manufacturing_semantics.py`，只做规范化，不重新读 CATIA：

```
原始 PMI (extract_pmi) ──┐
                         ├─→ 语义实体 (40) ──→ semantic-model.json
面级配对 (阶段五前置) ────┘
```

这样保留了两个层次的证据：原始层可以追溯每个 COM 字段，语义层给工艺推理一个稳定契约。

---

## 三、语义映射规则

### 3.1 类型映射

| CATIA 原生类型 | 统一 type | 统一 subType | 实测条数 |
|---|---|---|---|
| `FTA_NonSemanticDimension` | `DIMENSION` | `LINEAR_DIMENSION` | 17 |
| `FTA_Roughness` | `SURFACE_ROUGHNESS` | `RA` | 10 |
| `FTA_ReferenceFrame` | `DATUM_SYSTEM` | `DATUM_REFERENCE_FRAME` | 2 |
| `FTA_DatumSimple` | `DATUM` | `DATUM_FEATURE` | 1 |
| `FTA_Concentricity` | `GEOMETRIC_TOLERANCE` | `CONCENTRICITY` | 4 |
| `FTA_CircularRunOut` | `GEOMETRIC_TOLERANCE` | `CIRCULAR_RUNOUT` | 1 |
| `FTA_Circularity` | `GEOMETRIC_TOLERANCE` | `CIRCULARITY` | 1 |
| `FTA_Straightness` | `GEOMETRIC_TOLERANCE` | `STRAIGHTNESS` | 1 |
| `FTA_Text` | `TEXT_NOTE` | `FREE_TEXT` | 3 |

映射表还预置了 `CYLINDRICITY / FLATNESS / PARALLELISM / PERPENDICULARITY / POSITION / ANGULARITY / SYMMETRY / TOTAL_RUNOUT / PROFILE_*` 等类型，供其他零件复用。未知类型落 `UNSPECIFIED`，不猜测。

### 3.2 尺寸公差

- `nominalValue` → `value`（mm）
- `DimensionLimit.Limits` 的上下偏差 → `lowerDeviation` / `upperDeviation`
- 有上下偏差时算出 `toleranceWidth = upper - lower`、`minLimit / maxLimit`
- **未标上下偏差的尺寸**明确记 `limitsSpecified=false`、`toleranceGrade=null`，并附说明："可能适用一般公差，待工艺确认"

样件里 17 条尺寸只有 4 条给出上下偏差（1.7 / 4 / 4 / 42.5 mm），其余 13 条均为非语义尺寸，没有公差带。这是原始标注的真实状态，不是提取失败。

### 3.3 形位公差

- `tolerance_zone.form` 中文枚举 → 标准 zone 名，同时保留 `zoneFormNative`
  - `圆柱定义包络体` → `CYLINDRICAL_ZONE`
  - `圆环面定义曲面` → `TOROIDAL_SURFACE_ZONE`
  - `直平面带定义曲面` → `TWO_PARALLEL_PLANES_ZONE`
- `tolerance_zone.value` → `value`（mm）
- `material_condition.modifier` → `RFS / MMC / LMC`，中文枚举直接映射并保留原文

样件 7 条形位公差全部读到公差值：同心度 4×0.05、圆跳动 0.05、圆度 0.03、直线度 0.2。**没有一条给出基准引用**，所以 `datums` 留空，不自动继承参考框架里的 A——这是为了防止把基准错误绑定到不该约束的公差上。

### 3.4 粗糙度

- 主槽位 `fields[0]` → `value`，单位 `um`（CATIA 长度换算）
- `applicability / obtention` 保留原始枚举值
- `parameter` 固定为 `UNSPECIFIED`：R20 只暴露文本槽位，不开放 Ra/Rz 参数名、取样长度枚举。语义层不猜 Ra，但 `subType=RA` 标明这是主粗糙度槽位

样件 10 条粗糙度：`0.2 / 0.8 / 1.6 um`。

### 3.5 基准与基准体系

- `datum_simple.label` → `datumLabel = A`
- `reference_frame.datums` → `datums: ["A"]`

`FTA_ReferenceFrame` 有一条字段为空，记 `NOT_SPECIFIED` 而不补值。

---

## 四、几何关联

阶段五前置已经做过面级配对（25% 唯一率）。阶段四不重做算法，只把配对报告按 `nativeId` 合并进语义实体：

| 配对状态 | 语义层行为 |
|---|---|
| `resolved` | `geometryFaces` 写入唯一命中的面 id；`validation.status = VERIFIED` |
| `ambiguous` | `geometryFaces` 留空；`geometryMatch.candidateFaces` 保留全部候选；`validation.status = AMBIGUOUS` |
| `noCandidate` | `geometryFaces` 空；`validation.status = UNRESOLVED` |

每条都保留 `evidence`（直径约束 / 轴向长度约束 / 圆弧半径约束 / 类型约束）和 `features`（CATIA 特征级 label），方便后续工艺员确认。

样件结果：10 条唯一绑定、30 条歧义候选、0 条无候选。10 条唯一绑定全部是尺寸类，与前置报告的尺寸类 10/17 一致。

---

## 五、实现与产物

| 文件 | 作用 |
|---|---|
| `app/extractors/manufacturing_semantics.py` | 语义层核心：类型映射、公差规范化、面级配对合并 |
| `app/parser.py` | `build_model()` 增加 `manufacturingSemantics` 节点 |
| `app/main.py` | 新增 `semantics` 子命令，离线生成 `semantic-model.json` |
| `app/handlers.py` | 服务任务摘要增加语义计数 |
| `tests/smoke_semantics.py` | 17 项离线验收 |

产物：

- `backend/target/catia-native/A092-0003/native-model.json` —— 主解析产物，`manufacturingSemantics.validation=PENDING_CROSS_CHECK`（未跑配对时）
- `backend/target/catia-semantics/A092-0003/semantic-model.json` —— 合并配对后的语义模型
- `backend/target/catia-fusion/A092-0003/face-match-report.json` —— 阶段五前置的面配对证据

CLI：

```bash
# 1) 原生解析（产出 native-model.json，含未校验语义）
python -m app.main parse --part <CATPart> --out backend/target/catia-native --launch

# 2) 面签名与配对（阶段五前置，已有产物可跳过）
python -m app.fusion.step_faces --step <STEP> --out backend/target/catia-fusion/<零件>
python -m app.main match --native backend/target/catia-native/<零件>/native-model.json \
    --faces backend/target/catia-fusion/<零件>/faces.json --out backend/target/catia-fusion/<零件>

# 3) 生成最终语义模型
python -m app.main semantics --native backend/target/catia-native/<零件>/native-model.json \
    --match backend/target/catia-fusion/<零件>/face-match-report.json \
    --out backend/target/catia-semantics/<零件>
```

服务侧：`parse` 任务的结果摘要直接带 `manufacturingSemantics`，无需额外调用。

---

## 六、验收

| 项目 | 结果 |
|---|---|
| `tests/smoke_semantics.py` | **17/17 通过** |
| 真实 CATPart `parse --launch` | `ok=true`，40 标注、26 Shapes、318 参数、0 issues |
| HTTP 服务 `parse` 任务 | `succeeded`，摘要带语义计数，工作副本零残留 |
| `compileall` | 通过 |

验收脚本特别检查了"不伪造"：

- 未标注偏差的尺寸 `toleranceGrade` 必须为 null
- 粗糙度 `parameter` 必须为 `UNSPECIFIED`
- 歧义标注的 `geometryFaces` 必须为空
- 形位公差不得继承参考框架的基准

---

## 七、边界与后续

1. **面级唯一率仍只有 25%**：R20 的 label 只到特征级，30 条歧义需要 R32+ 的 `GetGeometricalComponentName` 或人工确认；阶段五会把它做成正式的数据冲突处理机制。
2. **粗糙度参数名未开放**：Ra/Rz 的区分要靠 STEP 侧 PMI 交叉校验或工艺员确认。
3. **图形化 PMI 折线仍不可读**：方案里的 OCR / 智能体 / 人工确认链路保留，不删除。
4. **形位公差缺基准**：本样件原始标注就没给基准，不是接口失败；其他零件若给了基准，语义层会照实读取。
5. **阶段五衔接**：`semantic-model.json` 的 `geometryFaces` 是面 id 列表，`source.nativeReference` 指回 CATIA 标注名，可直接作为融合层的 `pmiAnnotations` 输入。

---

## 八、结论

阶段四把"能看到 PMI 字段"推进到"能直接喂给工艺推理的制造语义"，同时用 `NOT_SPECIFIED / null / AMBIGUOUS` 明确划出不可知边界。阶段一～四已全部落地，下一步可以进入阶段五：CATIA 与 OCCT 数据融合（几何映射、数据来源管理、冲突处理、交叉验证）。
