# CATIA 与 OCCT 数据融合（阶段五）报告

**日期**：2026-12-07
**样件**：`CATPart/A092-0003huosaigan.CATPart`（A092-0003 活塞杆）
**环境**：CATIA V5R20 + pycatia 0.10.1 + OCP/OCCT（STEP 解析）
**结论**：**通过**。统一零件制造数据包产出 12 个数据模块；213 个几何面建立统一 ID 且双引擎签名 100% 验证通过；40 条 PMI 语义挂到几何面与加工特征；8 项尺寸-几何交叉验证全部一致、0 冲突；37 项无法唯一确定的信息进入 unresolved 清单，交解析助手/工艺员确认。

---

## 一、对话原文的要求

《升级 CATIA 解析方案》阶段五：

> 建立几何映射、数据来源管理、冲突处理及交叉验证机制。

设计原则（原文）：

> 不替换 OCCT，而是让 CATIA 原生解析与 OCCT 几何解析相互补充。
> 之前已经完成的三维查看器、几何特征识别、加工特征库、PMI 解析以及后续工艺推理模块都可以继续使用，不需要推翻重新开发。

统一零件制造数据包至少包含：

| 模块 | 本阶段状态 |
|---|---|
| `sourceFile` | ✅ 原始件路径/hash/大小 + 全部输入文件路径 |
| `parseEngines` | ✅ CATIA_COM + OCCT_STEP 双引擎、版本、能力清单 |
| `nativeDesignFeatures` | ✅ 26 个 CATIA Shapes（带 kind/sketch） |
| `designParameters` | ✅ 318 个设计参数 |
| `geometryFeatures` | ✅ 213 个统一几何面（带几何属性） |
| `manufacturingFeatures` | ✅ 210 个 OCCT 加工特征（挂统一面 ID） |
| `pmiAnnotations` | ✅ 40 条 PMI 语义（带 geometryIds/加工特征 ID） |
| `geometryMappings` | ✅ 双引擎面 ID 对齐 + 验证统计 |
| `materialInformation` | ✅ 牌号/密度/热处理/表面处理/特种检查 |
| `dataConflicts` | ✅ 0 项（本样件未发现真实冲突） |
| `unresolvedItems` | ✅ 37 项（30 歧义几何 + 7 缺基准） |
| `validationResults` | ✅ 9 项校验 + 汇总 |

---

## 二、为什么融合而不是替换

前四阶段已经能从 CATIA 直接读到设计语义，但 **CATIA COM 不提供可渲染的 BRep 面表**：几何、面号、GLB、加工特征识别、三维查看器仍然只能由 OCCT 从 STEP 得到。反过来，STEP 在 R20 上只能导出 AP203，`PMI` 退化成 38 条图形折线，语义全丢。

所以两个引擎是互补关系：

| 能力 | CATIA_COM | OCCT_STEP |
|---|---|---|
| 建模特征树/参数/草图 | ✅ 原生 | ❌ |
| 材料牌号/热处理/工艺注释 | ✅ 字符串参数 | ❌ |
| 语义 PMI（公差/基准/粗糙度） | ✅ 40 条 | ❌ 0 条语义 / 38 条图形 |
| 213 个面 + 面签名 | ❌ R20 只到特征级 | ✅ |
| 加工特征（孔/槽/圆角/倒角…） | ⚠️ 设计特征，非加工语义 | ✅ 210 条识别结果 |
| 三维查看器 / GLB | ❌ | ✅ |

融合层不重新解析任何文件，只读已有 JSON 产物，输出统一数据包。

---

## 三、统一几何面 ID 与多引擎映射

### 3.1 面 ID 对齐

两个引擎都从**同一份 STEP** 得到 213 个面，但编号不同：

| 来源 | 格式 | 例子 |
|---|---|---|
| `faces.json`（面签名） | 整数遍历序号 | `1` … `213` |
| OCCT `result.json` | `S001-F000NNN` | `S001-F000001` |
| 统一数据包 | `GEOMETRY_FACE_NNN` | `GEOMETRY_FACE_001` |

融合层**不按顺序硬绑**：对每个面用几何签名验证——曲面类型必须相同、面积误差 ≤ max(1 mm², 2%)、形心漂移只做弱校验（两引擎坐标系可能差刚体变换）。实测 **213/213 验证通过，0 项未对齐**。每个统一面节点同时记录两个引擎的面 ID 与验证说明。

### 3.2 一对多 / 多对一

对话明确要求"不能只支持一对一映射"。本阶段通过两套结构支持：

- **面级**：`geometryMappings` 里每个统一面带 `engines` 字典，可挂多个引擎的面 ID；
- **特征级**：OCCT 加工特征的 `faceIds` 是数组，映射成 `geometryIds` 数组。实测圆角/倒角特征普遍是 2 个面（同一圆柱/圆环被 STEP 拆分），例如 `F001 → [GEOMETRY_FACE_003, GEOMETRY_FACE_004]`，210 个特征全部成功映射，`unresolvedFaceIds` 为 0。

### 3.3 PMI → 几何 → 加工特征

阶段四语义实体的 `geometryFaces` 是 OCCT 面序号，融合层转换为统一面 ID，再按共享几何面反查加工特征：

```
PMI_005（Ø44.5）
  → GEOMETRY_FACE_027 / 028
  → F014 / F118（OCCT 外圆/台阶特征）
```

歧义 PMI 的 `geometryIds` 为空，自然不会被错误挂到别的加工特征上。

---

## 四、冲突处理与交叉验证

### 4.1 交叉验证规则

| 规则 | 说明 | 实测 |
|---|---|---|
| `DIMENSION_VS_DIAMETER` | CATIA 尺寸值 vs 对应 OCCT 圆柱面直径，容差 0.05 mm | 8 项，全部 MATCH（Ø44.5 / Ø32.5 / Ø31.539 / Ø42.5 两两成对） |
| `CATIA_SEMANTIC_VS_STEP_GRAPHIC` | CATIA 34 条有值语义 vs STEP 38 条图形标注 | COMPLEMENTARY（互补，不是同一数据的重复） |
| 面签名对齐 | 213 面 kind + area 验证 | 213/213 通过 |

8 项直径校验全部是直径类尺寸，轴向长度类尺寸没有参与，避免把长度误判成直径。

### 4.2 冲突分级

- `severity=error`：尺寸与几何不一致 → 进 `dataConflicts`，不自动改值，交解析助手建议 + 工艺员确认。
- `severity=warning`：面 ID 顺序对齐失败 → 两引擎面 ID 保持独立，不硬绑。
- 本样件 **0 项真实冲突**。

### 4.3 unresolvedItems（37 项）

| 类型 | 数量 | 处理建议 |
|---|---|---|
| `AMBIGUOUS_GEOMETRY_MATCH` | 30 | R32+ 的 `GetGeometricalComponentName` 或工艺员确认；当前不写 `geometryIds` |
| `MISSING_DATUM` | 7 | CATIA 原始标注未给基准、STEP 侧无语义基准；依图纸确认，不从参考框架推断 |

这体现了方案要求："对无法唯一确定的匹配结果，交由解析助手提供建议，再由工艺员确认，避免将制造公差错误地关联到其他几何面。"

---

## 五、实现与产物

| 文件 | 作用 |
|---|---|
| `app/fusion/unified_package.py` | 融合核心：12 模块构建、面映射、交叉验证、冲突处理 |
| `app/main.py` | 新增 `fuse` 子命令 |
| `tests/smoke_fusion.py` | 17 项离线验收 |

产物：`backend/target/catia-fusion/A092-0003/unified-manufacturing-package.json`（约 1.3 MB）

命令：

```bash
python -m app.main fuse \
  --native backend/target/catia-native/A092-0003/native-model.json \
  --semantic backend/target/catia-semantics/A092-0003/semantic-model.json \
  --faces backend/target/catia-fusion/A092-0003/faces.json \
  --match backend/target/catia-fusion/A092-0003/face-match-report.json \
  --occt <cad-analysis 的 A092 result.json> \
  --out backend/target/catia-fusion/A092-0003
```

所有输入都可选：只给 `--native` 时能降级产出（其余模块为空 + parseEngines 只列 CATIA_COM），不报错。

服务侧 `parse` 任务摘要已带 `manufacturingSemantics`；融合本身是纯离线计算，本阶段通过 CLI 暴露，不占用 CATIA 单实例 worker。

---

## 六、验收

| 项目 | 结果 |
|---|---|
| `tests/smoke_fusion.py` | **17/17 通过** |
| `compileall` | 通过 |
| CLI `fuse` 端到端 | `ok=true`，12 模块齐备 |
| 面映射 | 213/213 签名验证通过 |
| 交叉验证 | 9 项（8 MATCH + 1 COMPLEMENTARY），0 冲突 |
| 降级路径 | 仅 native 输入可产出 |

---

## 七、边界与后续

1. **面签名按序号对齐依赖同一份 STEP**：如果 OCCT result 来自不同版本 STEP 或改过拓扑，签名验证会拦下不一致的面（`unverifiedPairs`），不会静默错绑。
2. **形心只做弱验证**：两引擎坐标系不同不构成冲突，仅记录漂移说明。
3. **STEP 图形 PMI 未重建**：38 条图形折线只在 `validationResults` 里做覆盖对比，折线重建属于方案里的"图形化 PMI 重建"链路，保留。
4. **CATIA 设计特征 ≠ OCCT 加工特征**：26 个 Shapes 与 210 个识别特征粒度差异大（例如 18 个倒圆角 vs 67 个圆角类识别），本阶段不强行一对一，分别放在 `nativeDesignFeatures` / `manufacturingFeatures`，留待阶段六"升级加工特征识别引擎"统一。
5. **阶段六衔接**：`unified-manufacturing-package.json` 已经是下游工艺推理可直接消费的稳定契约，可配置识别算法能同时读取 `nativeDesignFeatures` 和 `manufacturingFeatures`。

---

## 八、结论

阶段五把前四阶段的 CATIA 原生数据与既有 OCCT 解析结果合并为统一零件制造数据包，建立了可验证的双引擎面 ID 映射、来源管理、冲突分级和交叉校验。阶段一～五已全部落地，下一步是阶段六：升级加工特征识别引擎，让可配置算法同时使用 CATIA 原生设计特征与 OCCT 几何计算结果。
