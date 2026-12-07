# CATIA 原生解析能力探测报告（阶段一）

> 实测环境：Windows + CATIA V5R20（`system_configuration.release = 20`），
> 零件 `CATPart/A092-0003huosaigan.CATPart`（活塞杆），pycatia 0.10.1 + pywin32。
> 探测方式：只读 COM，不保存、不改模型；复用已打开的 CATIA 会话（`--attach`）。
>
> 结论一句话：**PMI 可以原生读，40 条全中、数值与插件参考实现逐条一致；
> 但面引用在 R20 上只能精确到"特征级"，拿不到面级标识。**

## 一、能力矩阵（实测，非推断）

| 能力 | 结果 | 依据 |
| --- | --- | --- |
| `Part.AnnotationSets` 枚举 | ✅ | 1 个标注集「标注集.1」 |
| 标注总数 | ✅ 40 条 | 23 语义 + 17 非语义 |
| 粗糙度 `Roughness` + `field(i)` | ✅ 10/10 | Ra 0.2 / 0.8 / 1.6 |
| 尺寸值 `DimensionLimit.NominalValue` | ✅ 17/17 | 4.2 / 15 / 54 / 1304 … |
| 尺寸上下偏差 `DimensionLimit.Limits` | ✅ 4/4 有标注的 | 0/0.14、0.05/0.15、0/0.15、0/0.25 |
| 形位公差 `ToleranceZone.Form/Value` | ✅ 7/7 | 同心度 0.05、圆度 0.03、直线度 0.2 |
| 基准 `DatumSimple.Label` | ✅ | A |
| 基准框 `ReferenceFrame.AllDatumsSimple` | ✅（1 个有基准） | A；「基准参考系.1」本身无基准成员 |
| 文本 `Text.Text` | ✅ 3/3 | `R1抛光` ×2、`M` |
| 标注关联几何 `GetSurfaces` | ⚠️ 特征级 | 40/40 有引用，61 条，形如 `零件/零件几何体/旋转体.1/面` |
| 几何部件名 `GetNbrOfGeometricalComponent` | ❌ R32 才有 | R20 报 `Item.GetNbrOfGeometricalComponent` |
| `Part.FindObject` 反查面 | ❌ R20 无此方法 | 无法用 label 换回对象 |
| 标注位置 X/Y/Z | ❌ 写属性 | `Z` 为 Write Only |

## 二、与 CATIA 侧插件参考实现的一致性

拿 `零件解析文件/A092-0003.catia-recognition/pmi.json`（CATIA 插件 `plugin_version 1.1.3`
的原生读取产物）做基准逐条比对：

- **40 条标注一一对应**（命名差异只是显示名：我们读到 `粗糙度.2`，插件记 `曲面纹理.2`，编号一致）。
- 可对上的 30 条中，**数值、上下偏差、关联特征全部一致，差异 0 条**。
- 其余 10 条是粗糙度条目，值同样一致（1.6/0.8/0.2）。

也就是说：**原生读取这条通道的数据正确性是过关的，不是"读了个空壳"。**

## 三、踩过的五个坑（改代码前必读）

1. **VBA 数组必须 `Dim arr() As Variant`**。写成 `Dim arr` 再 `ReDim` 时，
   `GetSurfaces arr` 不报错，但数组全是 `Empty`——看起来"接口不可用"，
   极易把可用能力误判成不可用。
2. **`For i = 0 To n - 1` 会让内存宏编译失败**，报错却是"未知宏函数 SurfaceLabels"，
   指向函数名而不是语法。必须先把上界算到变量：`m = n - 1`。
3. **pycatia 没有 `Annotation.semantic_gdt()`**。形位公差的真实入口是
   `annotation.tolerance_zone()`（`Form` + `Value`）。
4. **`ReferenceFrame.AllDatumsSimple` 里是裸 `CATIADatumSimple`**，被 pycatia 按
   `Annotation` 包装，`type`/`datum_simple()` 全失败，`.name` 只给 `CATIADatumSimple0`。
   基准字母要走裸 COM 的 `Label`。
5. **`GetSurfaces` 返回的是字符串**（`零件/零件几何体/旋转体.1/面`），不是 COM 对象，
   元素上不能调 `.Name`。

## 四、阶段边界（重要）

- **几何这一层绕不开 STEP**。OCCT/CadQuery 读不了 CATPart 二进制，CATIA 只能把
  BRep 导出成 STEP/IGES 这类交换格式。所以原生通道是"叠加语义"，不是"替代转换"。
- **面级绑定在 R20 上做不完整**。`GetSurfaces` 只给到"某个特征下的面"，
  同一特征多个面无法区分；要落到具体面，只能靠"类型+轴+半径+面积+形心"做几何配对，
  必然产生 `candidate`/`inferred` 待确认项。
- **FTA 是独立模块**。本机既能打开带标注的 CATPart、也能通过 Automation 读到标注，
  说明当前授权可用；换工位需要重新用 `probe` 确认。
- **AP242 导出在 R20 上不存在**。工位已确认 R20 的 STEP 导出选项里没有 AP242 协议，
  只能导出 AP203，纯几何、无语义标注。因此"CATPart → AP242 STEP → 保留 PMI"这条路走不通，
  PMI 只能走原生 COM 通道。

## 五、服务现状与用法

服务目录 `services/catia-parser/`：

```
app/core/com_manager.py   COM 连接、文档生命周期（复用已开实例、不关用户文档）
app/core/vba.py           VBA 桥：GetSurfaces / DimensionLimit.Limits
app/core/capability.py    能力矩阵（只有实测通过才标 available）
app/extractors/features.py 阶段三：特征树、参数、关系、用户曲面
app/extractors/pmi.py     阶段四：40 条标注明细
app/parser.py             parse：native-model.json
app/probe.py              probe：capability-report.json + pmi-native.json
tools/eval_probe.py       开发期探针：Evaluate 脚本形态
tools/surface_probe.py    开发期探针：取面脚本形态
```

```bash
# 复用已打开的 CATIA，只探测能力
python -m app.main probe --part "D:/.../A092-0003huosaigan.CATPart" \
  --out backend/target/catia-probe/A092-0003 --attach --keep-open

# 解析零件，产出 native-model.json
python -m app.main parse --part "D:/.../A092-0003huosaigan.CATPart" \
  --out backend/target/catia-native/A092-0003 --attach --keep-open
```

本机实测输出（A092-0003）：26 个设计特征、318 个参数、40 条 PMI、61 条面引用、0 个 issue。

## 六、下一步（按方案阶段）

- **阶段二收尾**：作业队列 + 超时 + CATIA 崩溃恢复（COM 是 STA 单实例，只能串行；
  弹窗会挂住作业，需要可中断的看门狗）。
- **阶段三补齐**：草图几何、材料、参数值（当前只有名字），以及 `CATProduct` 装配。
- **阶段四补齐**：语义尺寸（`FTA_NonSemanticDimension` 之外的真语义尺寸）与
  复合公差 `CompositeTolerance`、投影公差带 `ProjectedToleranceZone`。
- **阶段五前置**：面级配对原型——用 `GetSurfaces` 的 label + OCCT 面几何做匹配打分，
  先跑出"可匹配率"，再决定要不要上 R32+ 拿 `GetGeometricalComponentName`。
