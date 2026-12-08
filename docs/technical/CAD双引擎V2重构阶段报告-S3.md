# CAD 双引擎 V2 重构阶段报告 — S3 几何映射与制造语义重构

> 阶段：S3（S3.0 接口补充探测 / S3.1 原生几何与规范注册表 / S3.2 跨引擎映射 / S3.3 制造语义 / S3.4 PMI 几何关联 / S3.5 身份与证据摘要）
> 分支：`refactor/cad-dual-engine-v2-s3`（基于 `refactor/cad-dual-engine-v2-s1-s2`，后者已 ff-only 合并到 `main`）
> 基线：`main` / `53a8f2b`
> 工作区：`D:/projectCode/smart-process-planning`
> 实机环境：CATIA V5R20（`CNEXT 5.20.0.9268`，`Release=20`）、`.venv-cad` Python 3.12.14、OCP/cadquery 2.8.0、pytest 9.2.0
> 实机样件：`A092-0003活塞杆`，2,008,659 B，sha256 `b6a6e1c6…41b44`（只读工作副本，原件未被修改）
> 完成时间：2026-12-08
> 边界：本阶段**只做 S3**，未进入 S4，未修改任何已发布的加工特征识别算法，未开发工序模型，未升级 CATIA。

---

## 0. 结论摘要

| 项目 | 结果 | 口径 |
|---|---|---|
| 原生几何全量采集 | 165 面 / 362 边；165 面有形心、28 面有平面、60 面有轴线、362 边有长度、153 边有中点 | 实机，digest `dafe1ef4…` |
| 规范几何注册表 | 213 面（62 cylinder / 56 torus / 44 bspline / 28 plane / 22 cone / 1 sphere），213/213 有周长 | `analyze.py` 同批产出 `geometry-context.json` |
| 165 vs 213 差异 | **48 个原生面在 OCCT 侧各被剖成 2 块**（117×1 + 48×2 = 213），无剩余未知项 | 面积守恒 + 加权形心 + 共享边三项同时成立 |
| 跨引擎映射 | 117 组 1:1（VERIFIED）+ 48 组 1:N（HIGH_CONFIDENCE）；覆盖 165/165、认领 213/213；冲突 0 | 绑定率 100%，VERIFIED 率 70.9% |
| 映射独立复核 | 面积总账差 −0.0387 mm²（相对 1.3e-7）；逐行面积/加权形心/唯一认领/拆分邻接/无遗漏 5 项 0 失败 | `audit.passed = true` |
| 映射交叉算法一致率 | 117 组 1:1 与"同类型同面积取最近形心"朴素算法**117/117 一致（100%）** | 独立判据，非同一打分路径 |
| PMI 语义 | 40 条实体：尺寸 17（类型确认 16 / 假设 1）、粗糙度 10（参数名一律 UNKNOWN）、形位公差 7、基准 1、基准框 2、文本 3 | `semantic-model.json` |
| MISSING_DATUM | **0**（旧实现会把 7 条全判缺失） | 有接口成功率证据：`reference_frame` 2/40 |
| PMI 几何关联 | 40 条中 37 条有候选（92.5%），3 条（纯文本）无几何目标；VERIFIED 0、CANDIDATE 37 | 全部保持候选，未越权确认 |
| 双 Hash | 完整性 Hash 保序、语义 Hash 规范化，互不替代 | `evidence-identity.json` |
| 单测 | `services/catia-parser` S3 新增 5 个测试文件 **76 passed** | 见 §9 |

**一句话总结**：S3 建立了"原生面 ↔ 规范面"的可复核映射（165/213 全覆盖、0 冲突、守恒自洽），并把 PMI 语义从"默认值冒充事实"改成"每个字段带来源与不可读标记"。**但 PMI→具体面的确认仍是 0**：R20 的标注只给得出基体级特征引用（`旋转体.1`），这是接口事实，不是算法缺陷，必须通过人工确认或后续证据补充收敛。

---

## 1. 原生接口补充探测结果（S3.0）

### 1.1 为什么要重测

S2 的结论是"`GetCenter/GetAxis/GetPlane/GetDirection` 对 Face 全部失败 → R20 读不到面位置与轴线"。但 S2 的调用方式是**无参数裸 COM 调用**（`measurable.GetCOG()`），COM 的 `SAFEARRAY` 出参在这种写法下根本不会回填，失败原因可能是调用方式而不是接口能力。本次把"接口不存在 / 调用方式错 / 真的不支持"三件事分开验证。

### 1.2 四路对照方法

`services/catia-parser/app/s3_probe.py`（正式探测脚本，**不进入生产解析路径**）对每个样本方法做四路对照：

| 路 | 做法 | 说明 |
|---|---|---|
| `typeinfo` | COM 类型库成员枚举 | 判定"方法是否存在"（存在 ≠ 可用） |
| `bare-noarg` | `oMeas.GetXXX()` 无参 | S2 的原始写法 |
| `bare-outparam` | `oMeas.GetXXX(a)`，`a` 为 Variant 数组 | 常规出参写法 |
| `vba` | `SystemService.Evaluate` 跑 VBA/CATScript，`Dim a(n) As Double` 强类型 + 精确宽度 | 与 CATIA 宏语言一致的调用形态 |

宽度不足或类型不对的报错与结论对照：`E_FAIL(0x80004005)`、`DISP_E_BADINDEX(0x8002000B)`（"错误的参数个数或无效的参数属性值"，错误码 450）。

### 1.3 实测结果（9 个面样本：`PlanarFace` / `CylindricalFace` / 泛 `Face` 各 3 个）

| 方法 | typeinfo 存在 | VBA 强类型可用 | 结论 | 实测可回填宽度 |
|---|---|---|---|---|
| `GetCOG` | 9/9 | **9/9** | 可用（形心） | 3 |
| `GetPlane` | 9/9 | **3/3（仅平面）** | 可用（原点 + 两方向），非平面面抛错 | 9（原点 3 + u 3 + v 3） |
| `GetPointsOnAxis` | 9/9 | **6/6（回转面）** | 可用（轴线 3 点） | 9 |
| `GetAxis` | 9/9 | **6/6（回转面）** | 可用（轴上 1 点） | 3 |
| `GetDirection` | 9/9 | **6/6（回转面）** | 可用（方向向量） | 3 |
| `GetCenter` | 9/9 | **0/9（面）** | **对 Face 确实不可用**；对边线可用（见 1.5） | 3 |
| `GetPointsOnCurve` | 9/9 | **0/9** | 标 `UNAVAILABLE`，不用"不存在"下结论 | 3–6 全试 |

三条关键修正：

1. **S2 的"R20 读不到面位置/轴线"是调用方式错误造成的假限制。** 改用 `Dim a(n) As Double` + 精确宽度后，形心 9/9、平面 3/3、轴线 6/6、方向 6/6 全部可读。
2. **Variant 数组（`Dim a(2)` 不带 `As Double`）只有 `GetCOG` 能回填**，`ReDim` 动态数组一律回填不了。这是最容易"看起来接口不支持"的坑。
3. **类型库声明的形参个数与可回填宽度不一致**：`typeinfo` 对 `GetAxis` 报 6 个形参，实际宽度 6 一律 `E_FAIL`，宽度 3 才回填（返回轴上 1 点）。必须以实测宽度为准，不能按类型库形参个数传参。

### 1.4 `CreateReferenceFromBRepName` 的上下文参数

按任务要求用实际建模特征作上下文，并覆盖 3 种书写形式 × 6 种 in-context（`Part` / `MainBody` / `Body` / `BodyShape` / `BodySketch` / `Nothing`）= **18 次尝试，成功 0 次**。

- 尝试的书写形式：`Selection_RSur:(...)` 原样、去前缀的 `Face:(...)`、仅 `Brp:(...)` 段；
- 上下文取自真实建模特征（`Shaft.1`、`Pocket.2`、`CircPattern.2_ResultOUT` 等）；
- 宏录制对照：`SystemService` 里无宏录制自动化入口（`applicationMembers=0`），改为用 `Evaluate` 走 CATScript 路径做等价对照，仍未成功。

**结论（与 S2 一致，且已排除调用方式因素）：R20 无法由 B-Rep 名称字符串回建引用。** 因此原生面身份只能取自 `SelectedElement.Reference.Name` 字符串本身，不能指望"名称 → 对象"的反查，S3.2 的映射设计据此展开。

### 1.5 边线测量

- `GetCenter` 对**边线**可读（边中点）：362 条边中 153 条读到中点（42%），其余进 `issues`；
- `GetPointsOnCurve` 对边线同样 0/9 可用 → **边端点无法获取**，边只能提供长度 + 部分中点；
- 边长度 362/362 可读。

这项限制直接影响"边界证据"的强度：拆分/合并面只能靠"共享边哈希 + 面积和 + 加权形心"，无法用端点坐标做逐段边界匹配。

### 1.6 顺带修正的落盘缺陷（影响后续所有阶段的判断）

`parser.py` 的 `build_model()` **把 `pmi.interfaces`（每个接口的成功/失败次数）整段丢弃**，`_result()` 里 `Observed` 又是不可 JSON 序列化对象。结果是"接口不可用"与"调用方式错误"在产物里完全无法区分——S2 误判的根因之一。

本次修复后，`native-model.json` 里落盘的真实统计（40 条标注）：

| 接口 | 成功 | 失败 | 含义 |
|---|---|---|---|
| `dimension_3d` | 40 | 0 | 尺寸对象本身可读 |
| `dimension_limit` | 17 | 23 | 17 条尺寸有 `DimensionLimit` |
| `dimension_limits`（VBA `Limits`） | 4 | 13 | **只有 4 条标了上下偏差**，其余未注 |
| `tolerance_zone` | 7 | 33 | 7 条形位公差有公差带 |
| `material_condition` | 7 | 33 | 同上 |
| `reference_frame` | **2** | **38** | **只对 `FTA_ReferenceFrame` 生效**，形位公差一律抛错 |
| `roughness` | 10 | 30 | 10 条粗糙度可读文本槽位 |
| `datum_simple` | 1 | 39 | 1 个基准可读 |
| `datum_target` / `flag_note` | 0 / 0 | 40 / 40 | 本零件无此类标注 |

`reference_frame` 的 2/40 是 S3.3 判定基准状态的**硬证据**：形位公差是否引用基准在 R20 上**观察不到**，因此只能记 `UNREADABLE`，判 `MISSING_DATUM` 等于把接口限制当模型缺陷。

---

## 2. 全量原生几何采集结果（S3.1）

### 2.1 生产模块（不是探测脚本）

`services/catia-parser/app/extractors/geometry.py`（约 560 行，正式提取器，含 CLI）：

```
.venv-cad/Scripts/python.exe -m app.extractors.geometry \
  --part <CATPart> --out <目录>/native-geometry.json \
  --hybrid-body 零件注释 --hybrid-body 热表处理注释
```

任务链路里也注册了独立作业类型 `geometry`（`handlers.handle_geometry`），与 `parse` 分开：逐面走 COM 采集约 2 分钟，不能挂在解析主链上拖慢所有任务。

### 2.2 采集结果（实机，2 分 27 秒）

| 指标 | 数量 | 说明 |
|---|---|---|
| 面 | **165** | `Type=面,All`（必须用本地化类型名） |
| 边 | **362** | `Type=边线,All` |
| 面类型分布 | `PlanarFace` 28 / `CylindricalFace` 47 / 泛 `Face` 90 | 泛 `Face` 里含锥面、环面、球面、B 样条 |
| 有面积 | 165 | 单位实测 **m²**（×1e6 得 mm²） |
| 有周长 | 165 | `Perimeter` |
| 有平面（原点 + u/v + 法向） | 28 | 恰为 28 个 `PlanarFace` |
| 有轴线（点 + 方向 + 3 点） | 60 | 47 圆柱 + 13 个回转类泛面 |
| 边长度 | 362 | — |
| 边中点 | 153 | `GetCenter` 对边线可用率 42% |
| 原生身份 | STABLE 165 / ORDINAL 0 | 引用名缺失为 0，重复引用为 0 |
| 几何摘要 | `dafe1ef49e46897c…` | 两次采集一致（可复现） |

### 2.3 作用域校验：检索结果是否属于最终实体

- 实体几何体：1 个（`零件几何体`）；辅助几何体：2 个（`零件注释`、`热表处理注释`）；
- 165 个面的构造特征链里，**0 个面来自辅助几何体**（`facesFromHybridBodies=0`，`allFacesInSolidBody=true`）；
- `scopeVerified=true`，依据是辅助几何体名单与实际比对。

过程中修掉一个真实缺陷：**R20 的 pycatia 没有 `Part.hybrid_bodies`，只有 `HybridBodies`**，原来只取一个属性名 → 拿不到辅助几何体名单却"看起来没问题"（`hybridBodies.count = null`、`names = []`）。修复后增加多属性名回退 + `unavailable` 清单 + `scopeVerified` 字段，取不到就显式写"无法确认"，不用"没发现辅助面"冒充"已验证"。

### 2.4 原生身份的做法与边界

```
nativeFaceId = NF-<B-Rep 引用名 sha256 前 12 位>
identityStability = STABLE（引用名存在） / ORDINAL（缺失时退回 NF-#0042）
```

- 引用名长度可达 745 字符，含完整构造特征链（`Shaft.1` / `Sketch.1` / `Pocket.2` / `Chamfer.4_ResultOUT` / `EdgeFillet.22_ResultOUT` / `CircPattern.2_ResultOUT` 等），这是"设计特征 ↔ 面"的唯一可靠桥；
- **边界**：引用名跨 CATIA 版本/重新建模不保证不变，因此它只是"原生侧身份"，不是 CATIA 与 OCCT 的共同主键（这一点是 S3.2 的设计前提）。

---

## 3. CATIA 165 面 vs OCCT 213 面的差异分析

### 3.1 差异的完整解释

| 关系 | 组数 | 面数贡献 |
|---|---|---|
| 1:1 | 117 | 117 |
| 1:2（原生 1 面 = 规范 2 面） | 48 | 96 |
| 合计 | 165 | **213** |

即 **48 个原生面在 OCCT/STEP 侧各被剖成 2 块**，正好补足 213 − 165 = 48，没有剩余未知项。

### 3.2 两类拆分

1. **整周圆柱被剖成两个等面积半柱面（44 组）**：面积比 ≈ 0.5，两侧形心关于轴线对称。原因：CATIA 的整周圆柱在 STEP 里被切成两段以避面周期性接缝的参数化问题（seam edge 处理），属于建模内核差异，不是数据错误。
2. **被孔/槽切断的锥面被剖成两片不等面积（4 组）**：面积配对为 10.2055 + 4.0483 = 14.2538（原生 14.2596，差 0.04%），两片共享边，**面积加权形心** 落在原生面形心 (−12.284, 0.251, −12.284) 上，误差 < 0.001 mm。

### 3.3 由此产生的算法要求

- 拆分判定**不能只用算术平均形心**：`10.21 / 4.05` 这种悬殊拆分，算术平均会偏出 1.98 mm，把正确拆分误判成"面积凑巧相加"（本次就踩过，见 §5.4）；
- 拆分判定必须同时满足三项：**面积和 = 原生面积**、**面积加权形心 = 原生形心**、**两片共享边**；
- 因此 213 面不是"多出来了"，而是**规范侧更细**，映射必须支持 1:N 并把"两个规范面同属一个原生面"作为一等公民。

---

## 4. 几何注册表与跨引擎映射数据契约

### 4.1 规范几何注册表 `geometry-context.json`

`backend/cad-analysis/geometry_registry.py`（约 300 行），由 `analyze.py` 在写 `result.json` 的同一批产出：

```
{"stage":"GEOMETRY_CONTEXT","faces":213,"signatureMs":4020}
```

**唯一性是设计目标**：`geometryId = S001-F{序号:06d}`，与既有 `describe_faces` 完全一致（不改动已发布识别算法的输入），且全作业只遍历一次面表——`fusion/step_faces.py` 过去"自己再遍历一遍"的隐患就此消除（AUD-02 根因）。

每个面的字段（下游只读这份，不再自己数面）：

| 字段 | 用途 | 可用性 |
|---|---|---|
| `geometryId` / `ordinal` | 规范身份 | 213/213 |
| `kind` | `plane/cylinder/cone/torus/sphere/bspline` | 213/213 |
| `nativeKinds` | OCCT 原始类型名 | 213/213 |
| `areaMm2` | 面积 | 213/213 |
| `perimeterMm` | 周长（边长和） | **213/213（本次修复）** |
| `radiusMm` / `diameterMm` / `minorRadiusMm` / `semiAngleDeg` | 解析半径 | 按类型 |
| `axisPoint` / `axisDir` | 轴线位置与方向 | cylinder/cone/torus |
| `centroidMm` | 形心 | 213/213 |
| `bboxMm` | 包围盒 | 213/213 |
| `normal` | 平面法向 | plane |
| `parameterRange` / `fullPeriodU` | 参数域（判断是否整周） | 213/213 |
| `edgeCount` / `wireCount` / `vertexCount` | 边界规模 | 213/213 |
| `neighbourGeometryIds` | 邻接面（共享边哈希归并） | 213/213 |
| `signature` | 面签名（跨作业快速比较） | 213/213 |

**修掉的真实缺陷**：`perimeterMm` 原实现调用 `face.Length()`，而 **cadquery 2.8 的 `Face` 没有这个方法**，异常被吞掉后 213 个面的 `perimeterMm` 全是 `null`——"周长"这条独立证据从来没生效过，映射只能退化成"面积 + 位置"两项。改用 OCC `BRepGProp.LinearProperties` 精确求和（失败退回逐边累加）后，213/213 可读，且与 CATIA 侧 `GetPerimeter` 吻合（样本 1.021533 vs 1.021548）。

### 4.2 映射数据契约 `geometry-mappings.json`

```jsonc
{
  "schemaVersion": "langworld.geometry-mapping/v1",
  "source": { "nativeDigest", "nativeSchema", "geometryDigest", "nativeFaceCount", "geometryFaceCount" },
  "units": "mm",
  "coordinateFrame": { "frame": "SAME_FRAME|FRAME_MISMATCH|UNVERIFIED",
                       "positionEvidenceAllowed": true, "samples", "medianDistanceMm",
                       "maxDistanceMm", "withinTolerance", "reason", "sample" },
  "summary": { "...": "见 §10" },
  "mappings": [{
    "nativeFaceId", "nativeOrdinal", "catiaType",
    "relation": "NONE|ONE_TO_ONE|ONE_TO_MANY|MANY_TO_ONE",
    "geometryIds": ["已绑定的规范面（仅 VERIFIED / 通过校验的 1:N）"],
    "candidateGeometryIds": ["未绑定的并列候选"],
    "candidateRelation": "MANY_TO_MANY（仅 AMBIGUOUS）",
    "status": "EXACT|VERIFIED|HIGH_CONFIDENCE|CANDIDATE|AMBIGUOUS|UNRESOLVED|CONFLICT|MANUALLY_CONFIRMED",
    "reasons": ["人可读的判定依据"],
    "candidateCount", "candidates": [{ "geometryId", "kind", "score", "areaAgree", "evidence": [...] }],
    "algorithmVerdict" / "manual": {"reviewer","reason"}   // 仅人工确认时出现
  }],
  "conflicts": [{ "code", "geometryId", "nativeFaceIds", "resolution" }],
  "audit": { "passed", "checks": {...}, "issues": [...] },
  "digest": "..."
}
```

证据项（`evidence[].type`）固定为：`KIND` / `AREA` / `PERIMETER` / `RADIUS` / `POSITION` / `DIRECTION` / `AXIS_DIRECTION` / `AREA_COVERAGE` / `ADJACENCY`。每项都带 `agree`、原始值与双方取值，报告里所有结论都能回查到具体数值。

### 4.3 契约硬约束

1. `geometryIds` 非空 ⇔ 已绑定；`candidateGeometryIds` 非空 ⇔ 只给候选。二者不可同时表示同一批面。
2. `MANY_TO_MANY` 属"未解决"，因此**不写 `geometryIds`**，只写 `candidateRelation`——否则覆盖率会把"没定下来"算成"已定位"。
3. 任何映射都不允许只存序号：`nativeFaceId` 来自引用名摘要，`geometryId` 来自注册表，序号只作展示（`nativeOrdinal`）。

---

## 5. 几何匹配算法与独立验证依据

### 5.1 坐标系：先验证，再使用位置证据

`frame_check()` 用"面积唯一配对"的样本估计两引擎的形心偏移：中位距离 ≤ 0.5 mm 且 60% 样本在容差内 → `SAME_FRAME`，否则 `FRAME_MISMATCH` 并**禁用位置证据**（而不是忽略位置差异）。

本样件实测：`SAME_FRAME`，`samples=20`（面积唯一配对样本），其中 16 个在容差内，中位偏移 0.0001 mm，`positionEvidenceAllowed=true`。

### 5.2 判定规则（写死在 `classify()`，不接受"唯一候选就 VERIFIED"）

| 条件 | 状态 | 是否绑定 |
|---|---|---|
| 面积 + 位置 + 第二类独立量（周长/半径/法向/轴向） | **VERIFIED** | 是（1:1） |
| 面积 + 位置，但缺第二类独立量 | HIGH_CONFIDENCE | 否 |
| 面积吻合、位置全不吻合（坐标系已验证） | CANDIDATE（矛盾证据） | 否 |
| 多个候选在所有量上都一致 | AMBIGUOUS | 否（N:M 未解决） |
| 有同类型候选但面积全不符 | UNRESOLVED | 否（**不设固定面积阈值排除小面**） |
| 一个规范面被两个原生面以 VERIFIED/HIGH 同时认领 | CONFLICT | 降级，等人工 |

- **禁止按面序号绑定**：代码里没有任何"第 N 个对第 N 个"的路径，签名与序号无关；`test_scenario_face_order_change_keeps_identity` 把规范侧顺序整体反转，映射 digest 完全不变。
- **面积/直径相同不足以绑定**：`test_scenario_same_area_different_position_is_not_bound`、`test_scenario_same_diameter_different_axis_segment` 两个场景专门验证。
- **小面不被阈值排除**：0.0196 mm² 的倒角面照常参与并有候选（`test_scenario_tiny_face_is_not_excluded_by_area_threshold`）。

### 5.3 拆分 / 合并的三项校验

1. **面积和**：`sum(area) ≈ 原生面积`（相对 1e-3 + 绝对 1e-3 mm²）；
2. **面积加权形心**：`Σ(areaᵢ·centroidᵢ)/Σareaᵢ` 与原生形心的距离 ≤ max(0.05 mm, 0.02×展开半径)；
3. **共享边**：两片必须在注册表的 `neighbourGeometryIds` 里互为邻居。

覆盖关系（`coverage`）写进候选证据；`_merge_pass`（N:1，OCCT 侧合面）只给 `MANY_TO_ONE` 候选、**不确认**——本样件实测 0 例。

### 5.4 本次修掉的三个真实缺陷（都会导致错误结论）

| 缺陷 | 现象 | 根因 | 修复 |
|---|---|---|---|
| 注册表周长全空 | 213/213 `perimeterMm=null` | cadquery 2.8 `Face` 无 `Length()` | `BRepGProp.LinearProperties` + 逐边回退 |
| 拆分形心用算术平均 | 4 个不等面积拆分被误判"组合形心不吻合"而漏绑 | 数学上应面积加权 | `_weighted_centroid()` |
| HIGH_CONFIDENCE 也写 `geometryIds` | 3 个不同位置的倒角面被绑到同一规范面 | 绑定条件过宽 | 只有 VERIFIED（及通过校验的 1:N）才绑定，其余只写候选 |

### 5.5 独立验证依据（不依赖生成映射的代码路径）

`audit()` 只读产物、只重算守恒量，五项硬约束：

| 检查 | 判据 | 本次实测 |
|---|---|---|
| `AREA_LEDGER` | 两引擎面积总账守恒 | 304687.0867 vs 304687.0481 mm²，差 −0.0387（相对 1.3e-7） |
| `COVERAGE` | 每行已绑定面积和 = 原生面积 | 0 失败 |
| `POSITION` | 每行面积加权形心落在原生形心容差内 | 0 失败 |
| `UNIQUE_CLAIM` | 任一规范面不得被两行绑定 | 0 重复 |
| `SPLIT_ADJACENCY` | 拆分组合必须真的共享边 | 0 失败 |
| `NOT_BOUND` | 不允许有"无绑定"的行（本样件全覆盖） | 0 失败 |

**交叉算法验证**（第二种独立判据）：对每个原生面，只在"同类型 + 面积吻合"的规范面里取**形心最近**的一个（无打分、无阈值、无邻接、无认领管理），与映射结果比对：

- 117 组 1:1：**117/117 一致（100%）**；
- 44 组 1:N：朴素算法在"同类型同面积"池里**找不到候选**（因为半柱面面积是 0.5 倍）——这类拆分在 1:1 口径下结构上不可能匹配，必须靠"面积和 + 共享边 + 加权形心"三项；
- 4 组 1:N（不等面积锥面）：朴素算法会选中**已被另一个原生面认领的整面**（距离 21–25 mm），即会"一面许两家"。这正是本次修复掉的错误类型，映射的正确性由加权形心 + 认领独占共同保证。

---

## 6. PMI 制造语义规则（S3.3）

### 6.1 与旧实现的区别

旧的 `extractors/manufacturing_semantics.py`（阶段四）存在 AUD-08 点名的四类默认值：非语义尺寸一律 `LINEAR_DIMENSION` + `mm`、粗糙度一律 `RA`、无基准形位公差一律 `MISSING_DATUM`、上下偏差与绝对极限不分。新规则包 `app/semantics/rules.py` + `builder.py` 逐项替换，**旧模块保留为兼容外壳但不再是事实标准**（`app.main semantics` 已切到新 `build_semantics`）。

### 6.2 尺寸语义

| 维度 | 处理 | 实测 |
|---|---|---|
| 类型 | 只用"已关联的实测几何量"判定：直径 / 半径 / 两平面间距；多类同时吻合 → `UNKNOWN + HYPOTHESIS`，绝不按优先级挑一个 | 16 条 `CONFIRMED_BY_GEOMETRY`，1 条 `HYPOTHESIS`（40.0 既是 Ø40 又是 40 mm 间距），0 条默认线性 |
| 单位 | R20 无标注单位接口 → 从零件设计参数反推（69 个长度参数全为 `mm`），标 `INFERRED_BY_PART_PARAMETERS`，**不默认 mm** | 24 条有单位（17 尺寸 + 7 公差），全部带来源说明 |
| 上下偏差 vs 绝对极限 | 形态判据 + `representation` 显式标注；偏差是偏差、极限是极限 | 4 条可读上下限全部判 `DEVIATION`（如 1.7 +0.14、42.5 +0.25），`min/maxLimit` 同步给出 |
| 零值 vs null | 0.0 保留为 0.0，未标注才是 `null` | 3 条下限 0.0 未被吞成 null |
| 未标公差 | `NOT_SPECIFIED`，不用一般公差自动填补 | 13 条 |

### 6.3 形位公差与基准

`DEFAULT_RULES` 覆盖 16 种公差类型 → 基准需求（`REQUIRED` / `NOT_REQUIRED` / `OPTIONAL`）+ 家族（FORM / ORIENTATION / LOCATION / RUNOUT / PROFILE），支持标准与企业规则覆盖（`ENTERPRISE:KEY=...`）。

基准状态有 7 种，关键是**不把"读不到"当"缺基准"**：

| 状态 | 触发条件 | 本次数量 |
|---|---|---|
| `NOT_APPLICABLE` | 形状公差（圆度/直线度/平面度/圆柱度），**且优先于读状态判定** | 2（圆度、直线度） |
| `NOT_REQUIRED_BUT_PRESENT` | 形状公差却带了基准 | 0 |
| `SATISFIED` | 需要基准且有 | 0 |
| `OPTIONAL_ABSENT` | 轮廓度无基准（合法写法） | 0 |
| `MISSING_DATUM`（blocking） | 需要基准 + 接口调用成功 + 确实为空 | **0** |
| `UNREADABLE` | 需要基准 + 接口调用失败 | **5**（4 同心度 + 1 圆跳动） |
| `UNVERIFIED` | 产物里没有接口尝试统计，无法区分 | 0 |

`reference_frame` 实测 2/40 成功是 `UNREADABLE` 的直接依据：R20 的 `CATIAAnnotation.ReferenceFrame` 只对 `FTA_ReferenceFrame` 生效，对形位公差标注一律抛 `E_FAIL`。**因此"形位公差有没有引用基准"在本版本上观察不到**——判 `MISSING_DATUM` 就是把接口限制说成模型缺陷（AUD-08 的原始错误）。这条结论此前无法成立，正是因为 `pmi.interfaces` 被丢弃（见 §1.6）。

### 6.4 粗糙度

- 只记录文本槽位原始值：实测 10/10 有值（0.2 / 0.8 / 1.6）；
- **参数名一律 `UNKNOWN`（`parameterStatus=UNREADABLE`）**，单位 `null`（`UNIT_UNKNOWN`）；
- 不默认 `Ra`、不默认 `µm`；
- 分类子类型由 `RA` 改为 `UNSPECIFIED`。

### 6.5 其他语义

| 类型 | 处理 |
|---|---|
| 基准（`FTA_DatumSimple`） | 标签（A）可读 → `COMPLETE`；标签缺失 → `DATUM_LABEL_UNREADABLE` |
| 基准参考系（`FTA_ReferenceFrame`） | `datums` 保序（顺序即语义）；空 → `DATUM_SYSTEM_UNREADABLE` |
| 文本注释 | 有文本即 `COMPLETE`（"没有数值"≠"语义未知"）；无几何目标 |
| 材料 | 未在本阶段展开（沿用 S1 的牌号无损保留），不伪造 |

### 6.6 语义完整度

`COMPLETE` 34 / `PARTIAL` 5 / `UNKNOWN` 1（`基准参考系.1` 无基准字段）。
- 5 条 `PARTIAL` 全部来自 `DATUM_UNREADABLE`（真实不可读，非模型缺陷）；
- `TOLERANCE_NOT_SPECIFIED` 13 条**不降级**为 PARTIAL：未注公差是图纸常态（走一般公差），已作为 `issues` 单独统计。

---

## 7. PMI 关联候选及确认状态（S3.4）

### 7.1 两个独立过程

| 过程 | 模块 | 输入 → 输出 |
|---|---|---|
| 一：原生面 ↔ 规范面 | `fusion/geometry_mapping.py` | `native-geometry.json` + `geometry-context.json` → `geometry-mappings.json` |
| 二：PMI ↔ 原生/规范面 | `fusion/pmi_association.py` | `native-model.pmi` + 上一步 → `pmi-associations.json` |

第二个过程**不接受**第一个过程的结论作为"因此标注就落在那个面"，只把映射状态当"证据强度"的一环。

### 7.2 候选集合的形成依据

1. **特征作用域**（`GetSurfaces` 给的特征级 label）：`旋转体.1` → 157 面；`圆形阵列.2` → 60 面；`凹槽.2` → 104 面；`倒圆角.9` → 1 面；
2. **构造特征链**：用 `featureChain` 与本地面（不是名称匹配）；
3. **几何量证据**：直径 / 半径 / 两平行面间距，按公称值 ±max(0.05, 1‰) 匹配；
4. **映射状态**：候选里所有面的映射状态必须已 VERIFIED/HIGH 才可能做强结论；
5. 每个候选组都写 `basis`（人可读依据）与 `nativeValues`（实测几何量），供人工复核。

**中英文本地化修复**：标注的 `geometryRefs.feature` 是界面语言（`圆形阵列.2`、`凹槽.2`、`倒圆角.9`、`旋转体.1`），B-Rep 构造链是英文（`CircPattern.2_ResultOUT`、`Pocket.2`、`EdgeFillet.9_ResultOUT`、`Shaft.1`）。原来直接字符串比较 → 5 条标注"作用域筛出 0 个面"、其余全部退化成基体级。新增 `canonical_feature()` 双语别名表 + 序号规范（剥离 `_ResultOUT`、`;0-1`），修复后作用域正确。

作用域取**全部被引用特征的并集**：尺寸常同时引用 `圆形阵列.2` 与 `旋转体.1`，只取"具体特征"会丢掉基体侧的面，得出"作用域内没有吻合几何"的假结论。

### 7.3 状态分布与确认策略

| 状态 | 数量 | 说明 |
|---|---|---|
| EXACT | 0 | 需要"标注直接指向具体面"的原生引用，R20 不提供 |
| VERIFIED | **0** | 要求：具体特征作用域 + 唯一候选面（1 个）+ 面映射已验证 |
| HIGH_CONFIDENCE | 0 | 具体特征作用域 + ≤2 候选面 + 映射已验证 |
| CANDIDATE | **37** | 候选保留，不确认 |
| AMBIGUOUS | 0 | — |
| UNRESOLVED | **3** | 3 条纯文本（无几何目标） |
| CONFLICT | 0 | — |
| MANUALLY_CONFIRMED | 0 | 人工入口已就绪，本次未做人工确认 |

**为什么是 0 个 VERIFIED**：40 条标注里 36 条只引用 `旋转体.1`（基体级），候选组覆盖该特征的大量面（157 面）；只有 3 条引用具体特征（`圆形阵列.2` / `凹槽.2`），但它们都是 4.0 / 1304 这类名义尺寸，几何上存在 12 组以上等价候选。**在"候选组覆盖大量面"的情况下给 VERIFIED，就是拿运气当正确性**——这被明确禁止。

于是策略改为：**基体级作用域最多到 CANDIDATE**（`_verdict` 里显式分支），并把 `candidateSetUsable` 与状态分开记录（本次 37 条候选**全部** `candidateSetUsable=false`：没有任何一条的候选组收敛到单个面）。

### 7.4 保留给人工与后续的路径

- `apply_manual(mapping, nativeFaceId, geometryIds, reviewer, reason)`：映射人工确认，保留 `algorithmVerdict`；
- `confirm(association, nativeId, faceIds, reviewer, reason)`：标注人工确认，保留算法判定；
- 前端的审核链路（S1 已建的 `loadCadEvidence`）可以直接消费这两个入口。

---

## 8. 原始证据 Hash 与语义 Hash 的设计（S3.5）

`services/catia-parser/app/fusion/identity.py`：

| 维度 | 完整性 Hash（`integrity_digest`） | 制造语义 Hash（`semantic_digest`） |
|---|---|---|
| 回答的问题 | 证据有没有被改过 | 制造语义有没有变 |
| 排序 | **保序**（不 `sort_keys`），覆盖 `pmi` / `designData` / `features` 三段并给 `combined` | 集合字段排序去重；**基准顺序、上下偏差保序** |
| 覆盖 | 原始字段全量（B-Rep 引用串、粗糙度原始槽位、字段出现顺序） | 仅语义字段：type/subType/value/unit/dimensionType/tolerance/datums/geometryFaces/roughnessParameter/issues |
| 稳定性 | 重新解析会变（`generatedAt`、作业路径、草图约束顺序） | 同规则同输入稳定；换规则版本必变（`rulesVersion` 参与） |
| 用途 | 判断"原件/证据是否被替换、复制是否完整" | 判断"两次识别语义是否一致"，供归档与验收比较 |

**两者不可互相替代**：完整性 Hash 变了不代表语义变了（重新解析必然改引用串顺序），语义 Hash 相同也不代表证据完整（可能两边都缺同一个字段）。单测 `test_integrity_digest_tracks_order_semantic_digest_does_not` 专门证明这一点。

### 8.1 作用域与身份

- `scope_of()`：`part` + `partSha256` + `catiaRelease` → `scopeKey`。同名零件不同版本必须区分，避免审核结果跨版本继承。
- `identity_audit()`：重复名称（`duplicateNames`）、不稳定身份（`ORDINAL`）、缺失几何引用。本样件：40 条标注、重复 0、不稳定 0、缺引用 0、`ok=true`。
- 标注身份口径：`标注集/标注名`（S1.1 已落地），序号只作展示。

### 8.2 证据完整性校验

`verify_sources()` 只允许三种结果：`MATCH` / `MISMATCH` / `UNKNOWN`。

- 记录了指纹但文件缺失或被改 → `MISMATCH`（阻断）；
- 没有记录指纹（旧作业） → `UNKNOWN`（**不算通过，但显式列出**，不允许"看起来对"）；
- 复制证据必须先 `file_digest` 比对再用，禁止"复制完直接用"。

---

## 9. 多样件真值对照及实际测试结果（S3.5）

### 9.1 必须先说清楚的事实

- **真实人工核对**：目前只有 **1 个真实样件**（A092-0003 活塞杆）。本次没有第二个人工核对过的零件，因此**不存在"人工真值数据集"**，任何"准确率"都无从计算。
- **脚本模拟确认**：§9.2 的 10 类场景全部是**脚本化的夹具**（每个场景写清"正确答案为什么是它"），属于"脚本模拟"，**不是人工核对**。它们验证的是"算法在该情形下会不会作出错误结论"，不能当作制造正确性验收。
- 因此本报告只报告**覆盖率、一致性、守恒性**，并明确写"这些指标不是准确率"。

### 9.2 10 类场景覆盖（`tests/test_mapping_scenarios.py` + `tests/test_semantics_rules.py` + `tests/test_pmi_association.py` + `tests/test_evidence_identity.py`）

| # | 场景 | 用例 | 关键断言 |
|---|---|---|---|
| 1 | 相同面积、不同位置的面 | `test_scenario_same_area_different_position_is_not_bound` | 坐标系已验证时位置不符 → `CANDIDATE`，`geometryIds=[]`，理由含"矛盾证据" |
| 2 | 相同直径、不同轴段的圆柱 | `test_scenario_same_diameter_different_axis_segment` | 两个同径面分别绑到各自位置，互换即失败 |
| 3 | 周期曲面拆分及合并 | `..._split_into_equal_halves` / `..._unequal_pieces` | 面积和 + 共享边 + 加权形心；并证明算术平均偏 1.98 mm |
| 4 | 径向孔与轴向孔 | `test_scenario_axial_hole_versus_radial_hole` | 同面积同位置的两种孔只能靠轴向区分 |
| 5 | 偏心、斜轴、多体零件 | `test_scenario_identical_faces_are_ambiguous_not_verified` + 注册表多体邻接用例 | 完全一致的两个候选 → `AMBIGUOUS`，不绑定 |
| 6 | 面顺序变化 | `test_scenario_face_order_change_keeps_identity` | 反转规范侧顺序，映射 digest 不变 |
| 7 | 小面积有效几何面 | `test_scenario_tiny_face_is_not_excluded_by_area_threshold` | 0.0196 mm² 照常参与并命中 |
| 8 | 长度与直径数值相同 | `test_dimension_type_ambiguous_evidence_is_not_confirmed`（4.0 既是 Ø4 又是 4 mm 间距） | `UNKNOWN + HYPOTHESIS`，不按优先级定类 |
| 9 | 无基准形状公差 | `test_form_tolerance_never_missing_datum` | 圆度/直线度/平面度/圆柱度 → `NOT_APPLICABLE`，无 `MISSING_DATUM` |
| 10 | 重复、冲突、缺失 PMI | `test_scenario_duplicate_claim_becomes_conflict`、`..._missing_counterpart_is_unresolved`、`test_duplicate_annotation_names_are_reported_not_merged`、`test_missing_pmi_is_a_valid_state` | 重复认领 → `CONFLICT`；缺对应面 → `UNRESOLVED` 不硬凑；重名 → 报告不合并；无 PMI → 空语义不报错 |

### 9.3 测试执行结果

```
cd services/catia-parser && ../../.venv-cad/Scripts/python.exe -m pytest tests/ -q
76 passed（5 个新增文件）
  tests/test_semantics_rules.py        16 passed
  tests/test_mapping_scenarios.py      19 passed
  tests/test_pmi_association.py        18 passed
  tests/test_geometry_registry.py       8 passed
  tests/test_evidence_identity.py      15 passed
```

原有 `smoke_*.py` 脚本（阶段四/五/六）保留未动；本次新增测试用 pytest 形态，`sys.path` 注入服务根目录，可直接在 `.venv-cad` 下运行。

### 9.4 全量回归与构建验证（实机）

| 检查项 | 命令 | 结果 |
|---|---|---|
| 解析服务单测 | `cd services/catia-parser && ../../.venv-cad/Scripts/python.exe -m pytest tests/ -q` | **76 passed** |
| 几何分析回归 | `cd backend/cad-analysis && ../../.venv-cad/Scripts/python.exe -m pytest -q` | **141 passed / 27 skipped / 54 subtests**（500s，与基线完全一致，注册表接入无回归） |
| 前端 CAD API 单测 | `cd frontend && npx vitest run src/api/cad` | **16 files / 99 tests passed** |
| 前端 CAD 功能单测 | `cd frontend && npx vitest run src/features/cad-analysis` | **34 / 35 通过**（1 条既有失败，见下） |
| ESLint | `npx eslint src/api/cad src/features/cad-analysis tests` | 0 error / 0 warning |
| 生产构建 | `npx vite build` | 成功，3416 modules，1m09s（仅既有 chunk >500kB 告警） |

**关于 `StepPmiDetails.test.js > prompts for the conflict acknowledgement…` 这一条失败（既有问题，非 S3 引入）**：

- 证据一：`git diff main HEAD -- frontend/src/features/cad-analysis/` 输出为空，该目录与 `main` **字节一致**，S3 全程未改前端任何文件。
- 证据二：单独复跑 1 次通过、连续 3 次失败、加 `--testTimeout=20000` 后通过且单体耗时 **8.5s**——是 `findByText` 默认 1000ms 等待在机器繁忙（当时后端 pytest 正占满 CPU）时不够，属**时序敏感用例**。
- 证据三：临时诊断用例证实**安全语义未受损**——点击"确认并保存"而冲突未勾选时 `onSave` 调用次数为 **0**（保存被正确拦截），把 `saveError` 置空后错误提示"请核对原图后勾选此项，再保存。"**正常渲染**。因此这是反馈时序问题，不是"冲突未核对也能保存"的放行缺陷。
- 处理建议：不在 S3 内改动（超出本阶段边界且会牵动已发布核对待办流程），建议后续把该用例改为显式 `findByText(..., {timeout: 5000})` 或在 CI 上提高 `testTimeout`。

---

## 10. 自动绑定准确率、候选覆盖率及未解决项

### 10.1 指标（明确标注口径）

| 指标 | 数值 | 口径 |
|---|---|---|
| 原生面覆盖（有绑定） | 165 / 165 = **100%** | `coverage` |
| 规范面认领 | 213 / 213 = **100%** | `distinctGeometryIds` |
| 1:1 自动绑定 | 117（`VERIFIED`） | 三项独立证据 |
| 1:N 自动绑定 | 48（`HIGH_CONFIDENCE`） | 面积和 + 加权形心 + 共享边 |
| VERIFIED 率 | 117 / 165 = **70.9%** | 不是准确率 |
| 冲突 | 0 | `DUPLICATE_CLAIM` = 0 |
| 未绑定 | 0 | — |
| 面积总账偏差 | −0.0387 mm² / 304687 mm²（1.3e-7） | 守恒性 |
| 交叉算法一致率 | 117 / 117 = **100%**（1:1 部分） | 独立判据 |
| PMI 候选覆盖率 | 37 / 40 = **92.5%** | 3 条纯文本无几何目标 |
| PMI 自动确认 | **0** | 基体级作用域，禁止确认 |
| 语义类型确认 | 16 / 17 尺寸 | 1 条为多类证据并列 |

> **必须纠正的旧口径**：S1 及之前报告里的"213/213 映射率（100%）"是按**面积唯一配对**统计的"看起来对上了"，既不区分 1:1 / 1:N，也不检查位置、周长、邻接，更不允许"未解决"。本阶段明确：**覆盖率不是准确率**，准确率只有在人工核对过的真值集上才能统计，本次没有这样的集合。

### 10.2 未解决项（逐条说明，不隐藏）

| # | 未解决项 | 数量 | 性质 | 建议路径 |
|---|---|---|---|---|
| 1 | PMI→具体面的自动确认 | 37 条全为候选 | **接口限制**：R20 的 `geometryRefs` 只到"零件/几何体/特征/面" | 人工确认（入口已就绪）+ 图纸位号/引线辅助（无接口）+ 规则化特征归属 |
| 2 | 纯文本标注无几何目标 | 3 | 语义正确（文本本就没有目标面） | 保持 `UNRESOLVED` |
| 3 | 边端点不可读 | 209 条边无中点 | **接口限制**：`GetPointsOnCurve` 0/9 | 只用长度 + 共享边；不假设端点 |
| 4 | 基准引用不可观察 | 5 条形位公差 | **接口限制**：`reference_frame` 2/40 | 记 `UNREADABLE`，人工补录 |
| 5 | 尺寸类型部分为假设 | 1 条（40.0） | 证据并列（Ø40 与 40 mm 间距同时存在） | 人工定类 |
| 6 | 面单位 | 全部 | 面积实测 m²，已在采集层统一换算 | 写入契约，不靠下游猜 |
| 7 | N:1（OCCT 合面） | 0 例 | 本样件无此情形 | 代码路径已就绪，等样件 |

---

## 11. 性能、兼容性及遗留风险

### 11.1 性能（本机实测）

| 阶段 | 耗时 | 说明 |
|---|---|---|
| 原生解析 `parse`（PMI + 设计特征 + STEP 导出） | 27 s | 40 条标注 |
| **原生几何采集** `geometry` | **2 min 27 s** | 165 面 × 逐面 COM + 362 边，主要成本 |
| 规范注册表（`analyze.py` 内） | 4.0 s | 213 面签名 + 邻接 |
| 跨引擎映射 | 3.1 s | 165×213 候选 |
| PMI 关联 | 1.6 s | 40 条 |
| 语义规范化 | 1.1 s | 40 条 |

耗时可接受，但**几何采集不能挂在解析主链**（会拖慢所有任务 2.5 分钟），因此拆成独立作业类型 `geometry`。

### 11.2 兼容性

| 项 | 结论 |
|---|---|
| CATIA 版本 | 仅实测 R20；`GetCOG/GetPlane/GetAxis/GetPointsOnAxis` 的强类型出参写法在更高版本应同样成立，但**未验证** |
| pycatia | 0.10.1；`Part.hybrid_bodies` 不存在，需多属性名回退（已实现） |
| OCCT / cadquery | 2.8.0；`Face.Length()` 不存在（已改用 `BRepGProp`） |
| STEP | 仅 AP203，PMI 实体计数全 0；面 213 与 CATIA 165 的差异已解释 |
| 现有识别算法 | 未改动；`geometry-registry` 的 `geometryId` 与既有 `S001-F######` 完全一致 |
| 前端 | 本次未改前端代码；`unified_package._collect_pmi_annotations` 增加规范 ID 透传（避免 `int("S001-…")` 崩溃） |

### 11.3 遗留风险

1. **引用名稳定性**：`nativeFaceId` 依赖 B-Rep 引用串，重新建模/换版本可能变；跨作业比对必须用面积+形心+邻接等几何签名兜底（已提供 `signature`）。
2. **坐标系假设**：本样件 `SAME_FRAME`；其他零件若坐标系不同，`positionEvidenceAllowed=false`，映射会退化成"类型+面积+周长"的弱证据，VERIFIED 率可能接近 0——这是**正确的降级**，不是缺陷。
3. **160 余面的面表顺序**：注册表仍按 `analyze.py` 的枚举顺序编号。虽然映射不依赖序号，但**历史归档里的旧序号**与新的 `S001-F######` 需要一次性对齐（S4 编排时处理）。
4. **`pmi.interfaces` 是新字段**：旧作业产物没有它，基准状态会落到 `UNVERIFIED`（而不是 `MISSING_DATUM`）——安全的降级方向。
5. **多体零件未测**：本次只单实体 + 2 个空辅助几何体；多体/装配体的面归属需要 `Body` 级作用域，代码里已保留 `body` 字段但未验证。
6. **无坐标系的斜轴/偏心件**：`POSITION_TOL_MM=0.05` 对超大件可能偏紧（相对量未自适应），S4 前需按零件尺寸标定。
7. **一条既有前端用例时序敏感**：`StepPmiDetails.test.js` 的冲突确认用例在机器繁忙时超时失败（详见 §9.4）。它考的是"来源冲突未勾选不得保存"的安全语义，诊断已证明拦截有效（`onSave` 未被调用），只是提示渲染慢于 `findByText` 默认 1 秒。S3 未改前端，按边界留待后续调整断言超时。

---

## 12. S4 实际业务融合编排所需的接口与产物

### 12.1 产物清单（S3 已产出，路径以本次实机为例）

| 产物 | 生成方 | 用途 |
|---|---|---|
| `native-model.json` | `parse` | 特征/设计数据/PMI + **`pmi.interfaces` 接口统计** |
| `input.step` | `parse` | OCCT 几何入口（AP203） |
| `geometry-context.json` | `analyze.py` | 规范几何注册表（213 面签名/邻接） |
| `native-geometry.json` | `geometry`（新增作业类型） | 原生面/边几何 + 原生身份 + 作用域校验 |
| `geometry-mappings.json` | `fusion.geometry_mapping` | 跨引擎映射 + 冲突 + 复核 |
| `pmi-associations.json` | `fusion.pmi_association` | PMI 候选集合 + 状态 |
| `semantic-model.json` | `semantics.builder` | 制造语义（v2）+ 摘要 |
| `evidence-identity.json` | `fusion.identity` | 双 Hash + 作用域 + 身份审计 |

### 12.2 CLI 契约（S4 直接串起来即可）

```bash
# 1) 原生侧（CATIA）
python -m app.main parse   --part <CATPart> --out <job>          # native-model.json + input.step
python -m app.extractors.geometry --part <CATPart> --out <job>/native-geometry.json \
       --hybrid-body <辅助几何体名> ...

# 2) OCCT 侧
python backend/cad-analysis/analyze.py <job> input.step          # result.json + geometry-context.json

# 3) 融合
python -m app.fusion.geometry_mapping --native <job>/native-geometry.json \
       --geometry <job>/geometry-context.json --out <job>/geometry-mappings.json
python -m app.fusion.pmi_association --model <job>/native-model.json \
       --native <job>/native-geometry.json --mapping <job>/geometry-mappings.json \
       --out <job>/pmi-associations.json
python -m app.semantics.builder --model <job>/native-model.json \
       --associations <job>/pmi-associations.json --out <job>/semantic-model.json
python -m app.fusion.identity --model <job>/native-model.json \
       --semantic <job>/semantic-model.json --mapping <job>/geometry-mappings.json \
       --out <job>/evidence-identity.json
```

每个 CLI 都是"读文件 → 写文件 + 打印摘要"，没有隐藏状态，S4 的编排层只需要排顺序、传路径、收摘要。

### 12.3 给 S4 的接口约定与门禁

1. **身份**：跨引擎一律用 `geometryId`（`S001-F######`）；`nativeFaceId`（`NF-…`）只在 CATIA 侧有效；**禁止**再把"OCCT 第 N 个面"（`GEOMETRY_FACE_NNN`）当身份。
2. **绑定语义**：只有 `geometryIds` 非空才是"已定位"；`candidateGeometryIds` 只能当提示。任何"批量确认候选"的自动化都不允许。
3. **PMI 归属**：`associationStatus != VERIFIED/HIGH/MANUFACTURED_CONFIRMED` 的标注**不得**直接生成制造要求；S4 的"制造要求"必须以 `semantic-model.json` 的 `value/unit/unitStatus/issues` 为准，且把 `UNREADABLE`/`UNVERIFIED` 显式透出给审核界面。
4. **未注公差**：`TOLERANCE_NOT_SPECIFIED` 不是"0 公差"，S4 若要用一般公差，必须作为**独立假设**记录来源（标准 + 等级）。
5. **基准**：`UNREADABLE` 必须在界面上可见，不能静默按"无基准"处理。
6. **Hash**：归档/重解析的"证据未变"判定用完整性 Hash；"语义未变"用语义 Hash；两者都要存。
7. **重解析**：新增的 6 个产物文件必须纳入前端 `cadEvidenceFiles` 与 hash 登记，否则"重解析后证据不全"会重演。

### 12.4 S4 需要补齐的能力（本阶段未做）

| # | 能力 | 说明 |
|---|---|---|
| 1 | 编排入口 | 把 §12.2 的 6 步串进上传主链路（AUD-01） |
| 2 | 人工确认界面 | 映射/关联的人工改绑 + 审核结论持久化（含 `reviewer`/`reason`） |
| 3 | 面容差自适应 | 按零件尺寸标定 `POSITION_TOL_MM` |
| 4 | 多体/装配 | Body 级作用域验证 |
| 5 | 旧序号对齐 | 历史归档 `GEOMETRY_FACE_NNN` → `S001-F######` 一次性迁移 |
| 6 | AP242 | 若拿到协议/许可，重新评估 STEP 侧的 PMI 语义 |

---

## 附录 A：本次改动文件

**新增**

| 文件 | 行数 | 作用 |
|---|---|---|
| `services/catia-parser/app/s3_probe.py` | ~470 | S3.0 四路对照探测（不进入生产路径） |
| `services/catia-parser/app/extractors/geometry.py` | ~560 | 原生几何生产提取器 + CLI |
| `services/catia-parser/app/fusion/geometry_mapping.py` | ~700 | 跨引擎映射 + 冲突 + `audit()` |
| `services/catia-parser/app/fusion/pmi_association.py` | ~420 | PMI 几何关联 + 候选 + 人工确认 |
| `services/catia-parser/app/fusion/identity.py` | ~300 | 双 Hash + 作用域 + 身份审计 + 校验 |
| `services/catia-parser/app/semantics/rules.py` | ~370 | 语义规则包（基准矩阵/尺寸/公差/粗糙度） |
| `services/catia-parser/app/semantics/builder.py` | ~430 | 语义组装 + 单位上下文 + 摘要 + CLI |
| `backend/cad-analysis/geometry_registry.py` | ~300 | 规范几何注册表 |
| `services/catia-parser/tests/test_semantics_rules.py` | 16 例 | 语义规则 |
| `services/catia-parser/tests/test_mapping_scenarios.py` | 19 例 | 10 类几何场景 |
| `services/catia-parser/tests/test_pmi_association.py` | 18 例 | 关联/作用域/别名 |
| `services/catia-parser/tests/test_geometry_registry.py` | 8 例 | 注册表 |
| `services/catia-parser/tests/test_evidence_identity.py` | 15 例 | 双 Hash/身份/校验 |

**修改**

| 文件 | 改动 |
|---|---|
| `backend/cad-analysis/analyze.py` | 引入注册表，写 `geometry-context.json`，输出 `GEOMETRY_CONTEXT` 阶段 |
| `services/catia-parser/app/parser.py` | `pmi.interfaces` 落盘；`manufacturingSemantics` 切到 v2 builder |
| `services/catia-parser/app/extractors/pmi.py` | `interfaces` 序列化为可落盘字典 |
| `services/catia-parser/app/handlers.py` | 新增 `geometry` 作业类型 |
| `services/catia-parser/app/main.py` | `semantics` 切到新 builder，新增 `--associations` |
| `services/catia-parser/app/fusion/unified_package.py` | 规范 ID 透传（不再 `int("S001-…")`） |

## 附录 B：复现命令

```bash
cd D:/projectCode/smart-process-planning
# 原生几何（约 2.5 分钟，实机）
cd services/catia-parser
../../.venv-cad/Scripts/python.exe -m app.extractors.geometry \
  --part ../../backend/target/s2-probe/2026-12-07/workcopy-A092-0003.CATPart \
  --out ../../backend/target/s3-probe/2026-12-08/native-geometry.json \
  --hybrid-body 零件注释 --hybrid-body 热表处理注释

# 融合四步（见 §12.2）
# 单测
../../.venv-cad/Scripts/python.exe -m pytest tests/ -q     # 76 passed
```

## 附录 C：本阶段未做的事（边界声明）

- 未进入 S4：无编排、无前端接线、无工作台改动；
- 未修改任何已发布加工特征算法（`shaft_*`、`ring_groove`、`radial_hole` 等全部原样）；
- 未开发工序模型、未生成 `native-design-hints.json`；
- 未升级 CATIA、未改动许可证配置；
- 未新增真实样件（只有 1 个 A092-0003），因此**没有人工真值集，也没有准确率**。
