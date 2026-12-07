# CATIA 原生设计数据解析（阶段三）报告

**日期**：2026-12-07
**样件**：`CATPart/A092-0003huosaigan.CATPart`（A092-0003 活塞杆）
**环境**：CATIA V5R20（`release=20`）、pycatia 0.10.1、`.venv-cad`
**结论**：**通过**。阶段三要求的六类数据（特征树、参数、尺寸、草图、材料、几何引用）均已落地；其中材料牌号、热处理、表面处理、零件属性是从 CATIA 字符串参数中挖出来的，价值高于预期。

---

## 一、对话原文的要求

《升级 CATIA 解析方案》阶段三：

> 提取建模特征树、参数、尺寸、草图、材料和几何引用。

接口映射表里的优先级：

| 解析内容 | 接口 | 优先级 | 本阶段状态 |
|---|---|---|---|
| 零件基本信息 | PartDocument / Product | P0 | ✅ 原有 |
| 零件建模特征树 | Bodies / Shapes | P0 | ✅ 升级为带类别+草图关联的树 |
| 设计参数 | Parameters | P0 | ✅ 升级为值+单位+归属 |
| 尺寸及尺寸公差 | Parameters / FTA | P0 | ✅ 草图尺寸 29 条 + PMI 尺寸（阶段四） |
| 草图及约束 | Sketches / Constraints | P1 | ✅ 74 几何 / 71 约束 |
| 材料信息 | MaterialManager | P1 | ⚠️ MaterialManager 不可达，改用字符串参数，拿到牌号+工艺 |
| 几何测量 | SPAWorkbench / Measurable | P1 | ❌ R20 上取不到 Measurable（详见第六节） |
| 设计公式 | Relations | P2 | ✅ 关系名清单（原有） |

---

## 二、实测数据（A092-0003）

来自 `backend/target/catia-native/A092-0003/native-model.json` 的 `designData`：

| 数据 | 数量 | 样例 |
|---|---|---|
| 参数 | 318 | `360deg`（FirstAngle）、`25mm`（草图偏移约束） |
| 参数名+值字符串 | 318/318 | 其中 247 个数值型 `Value`，71 个枚举/字符串型只有 `ValueAsString` |
| 草图 | 2 | 草图.1（65 几何 / 64 约束）、草图.3（9 几何 / 7 约束） |
| 草图几何 | 74 | 轴 1、点、直线、圆（按 `CatGeometricType`） |
| 草图约束 | 71 | 平行(8)、相合(2)、偏移(1)…，其中 **29 条带尺寸值** |
| 特征树 | 1 Body / 26 Shapes | 旋转体.1(shaft)、凹槽.2(groove)、圆形阵列.2(pattern)、倒角/倒圆角×22 |
| 草图关联 | 2 个 Shape | 旋转体.1 ← 草图.1；凹槽.2 ← 草图.3（裸 COM `Shape.Sketch.Name`） |
| 用户曲面 | 29（仅 count） | R20 上 `Item()` 抛错，无法枚举名称 |
| 轴线系统 | 0 | 无 |

**草图尺寸值**：`25 / 15.77 / 20 / 26.9 / 14 / 21.25 / 45 / 1250 / 16.25 / 17 / 4 / 45deg / 30deg / 22.25 / 2 / 80 / 5 / 6 / 3 / 15 / 4.2 / 1.7 mm(deg)`。

其中 `1250`、`4.2`、`1.7` 与阶段五前置配对里从 OCCT 面坐标算出的轴向间隔（`1304-1250=54` 之外的多个分段）完全对得上——**草图尺寸与几何同源**，可作为配对阶段的独立校验依据。

### 材料与工艺（重点发现）

R20 上 `Part.MaterialManager`、`Part.Material`、`Document.Materials` 全部不可达，但 CATIA 把这些信息存进了**字符串参数**，读出来比 MaterialManager 更有业务价值：

| 字段 | 值 | 来源参数 |
|---|---|---|
| 材料牌号 | `1Cr11Ni2W2MoV/GJB2294-1995` | `零件注释\材料标准\1` |
| 材料类型 | `Steel` | `A092-0003活塞杆\材料` |
| 密度 | `7860 kg/m³` | `Part.Density` |
| 热处理 | `HRC35~44`、`热处理按HB5013-1996规定的Ⅲ类级别检查` | `热表处理注释\热处理\*` |
| 表面处理 | `Φ40f7外表面镀铬0.03～0.05，…其余表面钝化` | `热表处理注释\表面处理\1` |
| 特种检查 | `零件需磁力探伤，按GJB2028A-2007检查…` | `零件注释\特种检查\1.1` |
| 未注要求 | `未注尺寸公差按HB5800`、`未注表面粗糙度Ra3.2`、`未注尖边按R0.1-R0.3`、`未注MJ螺纹首尾按GJB 52-1985` | `零件注释\*` |
| 零件属性 | 产品型号 A092、零组件代号 A092-0003、零组件名称 活塞杆、密级 内部、版次 0 | `属性\*` |

注意：`属性\材料牌号` 字段本身是**空的**，真实牌号写在 `零件注释\材料标准` 里。提取器同时保留两者，并按"含 Cr 的字符串优先"选出牌号。

---

## 三、实现

新增 `app/extractors/design_data.py`，五个提取函数：

| 函数 | 职责 |
|---|---|
| `extract_parameters` | 遍历 `Part.Parameters`：`Value` / `ValueAsString()` / 单位 / 归属特征（从反斜杠路径推断） |
| `extract_sketches` | 遍历所有 Body 的 Sketches：`geometric_elements`（`geometric_type` + name）与 `constraints`（Type / Mode / Status / Dimension.Value + ValueAsString） |
| `extract_feature_tree` | Body → Shapes，名称前缀推断特征类别（shaft/groove/pattern/fillet/chamfer…），裸 COM 读 `Shape.Sketch.Name` 挂接草图 |
| `extract_material` | `Part.Density` + 从字符串参数抽材料牌号/类型/热处理/表面处理/特种检查 |
| `extract_geometry_refs` | 用户曲面、轴线系统的 count 与可枚举名称 |

另有 `extract_notes`（工艺注释）、`extract_attributes`（零件属性）、`counts`（汇总统计）。

接入点：

- `parser.collect()` → `native-model.json` 新增 `designData` 节点，顶层 `issues` 合并设计数据问题
- `probe.build_report()` → `capability-report.json` 新增 `designDataSummary`
- `capability.build_matrix()` → 新增 6 个阶段三能力项（参数值、草图几何、草图约束、材料密度、材料牌号、用户曲面枚举）
- `handlers.handle_parse()` → 服务任务摘要新增 `designData`，调用方不用下载 JSON 就能看到关键计数与牌号

---

## 四、验收

| 项 | 结果 |
|---|---|
| CLI `parse` | ✅ `issues=0`，318 参数 / 2 草图 / 74 几何 / 71 约束 / 29 尺寸 / 26 形状 |
| CLI `probe` | ✅ `issues=0`，26 项能力矩阵（阶段三新增 6 项） |
| 服务端 `parse`（工作副本） | ✅ 产物含 `designData`，原始件 sha256 未变 |
| `tests/smoke_service.py` | ✅ **13/13**（会话、parse、PMI、原始件保护、工作副本关闭、产物下载、probe、能力查询、排队取消、串行完成、无残留） |
| 编译 | ✅ `compileall -q app` |

服务仍在 `http://127.0.0.1:8710` 运行；用户 CATIA 窗口与 A092 零件未被关闭。

---

## 五、踩坑记录

1. **VBA/脚本坑不在本阶段，但 pycatia 封装坑很多**：
   - `Parameter.Value` 对枚举型参数是 `null`，但 `ValueAsString()` 有值（`CstAttr_Mode_Constrained`）。判定"读不到"必须两个都看。
   - `ValueAsString()` 的单位后缀提取不能用"剔除数字字符"的笨办法：`360deg` 会被截成 `dg`。改用正则 `^数值(?:e...)?\s*(.*)$`。
   - `GeometricElement` 只有 `geometric_type` 和 `name`；`start_point` / `end_point` 等属于子类（`Line2D`），`GeometricElement` 包装拿不到。
   - `Constraint.Dimension` 对几何约束（平行/相合）抛 COM 错误属常态，只有尺寸约束才有。
   - `Shape.Sketch` 在 pycatia 包装上无 `.name`，但裸 COM `shape.com_object.Sketch.Name` 可读。
   - `UserSurfaces.Item(i)` 在 R20 抛 `方法 Item 失败`——只能读 count，不能枚举；不要伪造空数组。
   - Shape 没有 `Type` / `TypeName`（`Item.TypeName`），只能从名称前缀推断类别。

2. **材料**：`MaterialManager` 挂不到 Part/Document/Product 任何一处；真正的牌号与工艺要求藏在字符串参数里，是本次最有价值的发现。

3. **几何测量**：`app.com_object.GetWorkbench` 不存在；`doc.get_workbench("SPAWorkbench")` 返回的 `Workbench` 包装没有 `GetMeasurable`；pycatia 的 `create_measurable(spa_workbench, com_reference)` 需要裸 workbench，而 R20 上拿不到。**判定为 R20 不可用**，不从阶段三阻塞后续。

---

## 六、边界与下一步

- **设计特征 ≠ 加工特征**：26 个 Shape 里 22 个是倒角/倒圆角，它们只是设计历史，不等于工序。阶段六的加工特征识别仍需保留，只是多了一批输入。
- **材料牌号的可信度**：来自零件注释文本，未做自然语言结构化（如"HRC35~44"应拆成硬度下限/上限）。这一步适合交给工艺推理层。
- **草图尺寸 vs PMI 尺寸**：草图 29 条是"设计时输入"，PMI 40 条是"制造要求"，两者有重叠但不一一对应。统一制造数据包应分别保留，由 `dataConflicts` 处理差异。
- **几何引用仍停在特征级**：阶段五前置的面级配对可匹配率 25%（尺寸类 58.8%），本阶段新增的草图尺寸可作为额外约束通道，有机会把尺寸类再往上提。

**建议下一步**：把草图尺寸并入阶段五的配对打分（当前 4 条证据通道 → 5 条），重跑可匹配率；或者进入阶段六，用原生特征类别（shaft/groove/chamfer/fillet）作为加工特征识别的先验。
