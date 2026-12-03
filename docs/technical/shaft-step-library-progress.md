# 轴类 STEP 样件分析与加工特征库补充进度

记录更新于 2026-12-03。分析目录为 `D:\projectCode\TMCAD\shaft`，覆盖 `0.stp` 至 `892.stp`。

## 进度汇总

- STEP 实体初筛 893 件，其中标准文件头 893 件。
- Open CASCADE B-Rep 导入成功 893 件，失败 0 件。成功项中多实体 102 件、无实体 1 件。
- 全部 893 件均有处置记录。批量精确识别成功 699 件，超时 86 件，超出模型上限 0 件，不符合单实体识别条件或被系统拒绝 108 件，其他失败 0 件。
- 精确识别完成的文件中，651 件有自动命中，48 件未判定主轴。
- 三个 6.1 Terra 子代理分段调查样件编号 0–299、300–599、600–892，并复核了锥底孔、孔口锥、凸肋和圆端槽。

首轮记录 532 件，续跑处置 361 件。续跑先用 B-Rep 排除多实体、无实体和超限文件，其余模型走系统识别，省略 GLB 网格导出。续跑单件精确识别限时 60 秒。在 8 个较小的超时模型上将重试时限延至 180 秒，恢复 3 件。其余超时项保留 B-Rep 结果，仍待精确识别。

## 特征库更新

| 特征 | 入库结果 | 样件和证据 |
| --- | --- | --- |
| 轴向锥底盲孔 `SHAFT_AXIAL_CONICAL_BLIND_HOLE` | 可启停自动识别。支持端面直接开口及经同轴扩径内锥面开口。 | `27.stp`、`29.stp`、`310.stp` 验证实物锥底，`111.stp`、`232.stp` 验证同轴扩径入口的口径、锥角和深度。 |
| H07 沉头孔 | 增加孔口内锥样件。实际用途保留图纸核对。 | `28.stp` 的孔口与孔壁同轴，入口锥面轴深 0.625 mm。 |
| H12 中心孔候选 | 补充双端同轴 60° 扩径孔口样件。 | `232.stp` 的两端孔口均为 Ø8.5，定位用途待按图纸核对。 |
| H15 内部台肩／孔底 | 增加完整锥底和分片锥底样件。 | `27.stp` 的锥底深 2.043 mm，`310.stp` 的两片锥面共用一个锥底。 |
| M14 局部凸台、扁位 | 增加轴向凸肋的核对依据，扁位规则新增参考外圆包络校验。 | `601.stp` 加入前会误报两个扁位和一个双扁位，复跑后三者均已排除。 |
| C03 带键槽轴 | 增加轴向圆端槽样件，键连接用途待图纸核对。 | `605.stp` 的两圆端相距 54 mm，槽宽 32 mm，全长 86 mm。 |
| T04 外圆锥面、T10 球面／球头 | 补充自动识别的实物样件。 | `762.stp` 的两段锥面和 `619.stp` 的 R150 外球冠。 |
| T14 圆弧底环槽、H14 平底沉孔 | 补充自动识别的实物样件。 | `258.stp` 的 2 mm 宽圆弧底槽及 Ø30 × 20 mm 扩径孔段。 |

轴类识别条目回归测试 13 项通过，前端相关测试 18 项通过。整套 CAD 测试中的环槽阈值断言失败已在基线复现。

## 四项规则接入与定向复验

使用上一轮扫描的孔、外圆及扁位命中挑选复验样件，并以轴向凸肋和无新增特征样件补充对照。本轮将 C04、H12、H15、M14 接入自动识别。加工特征库共 72 种，其中自动识别 43 种、图纸核对 29 种。

| STEP 文件 | 本轮命中 | 复核结果 |
| --- | --- | --- |
| `5.stp` | 0 | 对照件，四项规则均未命中。 |
| `27.stp` | H15 ×1 | 锥底顶角 118°，随所属盲孔记录。 |
| `29.stp` | H15 ×1 | 锥底顶角 118°，随所属盲孔记录。 |
| `36.stp` | C04 ×1 | 两块扁位共享轴身外圆，对边距 17.5 mm。 |
| `111.stp` | H15 ×1 | 命中锥底。90° 孔口作为 H12 的排除对照。 |
| `232.stp` | C04 ×1、H12 ×2、H15 ×2 | 双端各有一处 60° 同轴锥形孔口和闭合锥底，顶尖定位用途待图纸核对。 |
| `258.stp` | H15 ×1 | Ø26 主孔和 Ø30 扩径段之间的环形肩面，面积约 175.929 mm²。 |
| `310.stp` | C04 ×1、H15 ×1 | 双扁位对边距 12 mm，孔底两片锥面归为同一个 120° 锥底。 |
| `601.stp` | M14 ×1 | 识别凸高 5 mm、宽 10 mm、长 70 mm 的轴向矩形凸肋。 |
| `713.stp` | C04 ×1、H12 ×1、H15 ×1 | 同件包含带扁位轴、60° 孔口候选及所属孔的锥底。 |

本轮使用系统配置定向复验 10 件。下方批量命中统计和全量逐件表保留上一轮扫描结果。

## 批量识别命中

同件同特征类型计一次。轴向锥底盲孔包含定向复跑结果。其余类型统计来自批量识别快照。

| 特征编码 | 样件数 | 样件举例 |
| --- | ---: | --- |
| `PISTON_ROD_OPPOSED_WRENCH_FLATS` | 82 | `20.stp`、`34.stp`、`36.stp`、`44.stp` |
| `SHAFT_AXIAL_BLIND_HOLE` | 15 | `178.stp`、`251.stp`、`261.stp`、`322.stp` |
| `SHAFT_AXIAL_CONICAL_BLIND_HOLE` | 23 | `27.stp`、`29.stp`、`111.stp`、`148.stp` |
| `SHAFT_AXIAL_THROUGH_HOLE` | 18 | `106.stp`、`256.stp`、`307.stp`、`421.stp` |
| `SHAFT_BALL_END` | 1 | `619.stp` |
| `SHAFT_CHAMFER` | 215 | `7.stp`、`8.stp`、`9.stp`、`10.stp` |
| `SHAFT_CONICAL_BORE_WITH_PORT` | 1 | `574.stp` |
| `SHAFT_COUNTERBORED_HOLE` | 1 | `258.stp` |
| `SHAFT_ECCENTRIC_JOURNAL` | 22 | `107.stp`、`108.stp`、`139.stp`、`159.stp` |
| `SHAFT_EDGE_CHAMFER` | 120 | `8.stp`、`18.stp`、`28.stp`、`37.stp` |
| `SHAFT_EDGE_FILLET` | 156 | `8.stp`、`18.stp`、`19.stp`、`40.stp` |
| `SHAFT_EXTERNAL_CONE` | 9 | `51.stp`、`174.stp`、`177.stp`、`355.stp` |
| `SHAFT_EXTERNAL_CYLINDER` | 651 | `0.stp`、`1.stp`、`3.stp`、`4.stp` |
| `SHAFT_FACE` | 479 | `4.stp`、`5.stp`、`6.stp`、`7.stp` |
| `SHAFT_FLAT` | 112 | `20.stp`、`34.stp`、`36.stp`、`40.stp` |
| `SHAFT_HOLLOW_SHAFT` | 14 | `106.stp`、`421.stp`、`458.stp`、`496.stp` |
| `SHAFT_INTERSECTING_OIL_HOLES` | 4 | `210.stp`、`684.stp`、`745.stp`、`815.stp` |
| `SHAFT_RADIAL_HOLE` | 28 | `11.stp`、`13.stp`、`36.stp`、`98.stp` |
| `SHAFT_RING_GROOVE` | 77 | `4.stp`、`5.stp`、`9.stp`、`10.stp` |
| `SHAFT_ROUND_BOTTOM_ANNULAR_GROOVE` | 2 | `258.stp`、`262.stp` |
| `SHAFT_ROUND_KEYWAY` | 27 | `51.stp`、`105.stp`、`149.stp`、`161.stp` |
| `SHAFT_SHOULDER_FACE` | 272 | `0.stp`、`10.stp`、`11.stp`、`15.stp` |
| `SHAFT_STEPPED_AXIAL_BORE` | 20 | `25.stp`、`53.stp`、`119.stp`、`133.stp` |
| `SHAFT_STEPPED_SHAFT` | 54 | `15.stp`、`25.stp`、`35.stp`、`47.stp` |

## 逐件记录

精确识别列包含同件每种特征的命中次数，轴类编码的 `SHAFT_` 前缀从该列省略。曲面计数取导入后的 B-Rep，导入失败时另记录 STEP 文本中的 `ADVANCED_FACE` 实体数。

| STEP 文件 | B-Rep 实体／面数 | 曲面 | 加工特征识别 | 定向核对 |
| --- | --- | --- | --- | --- |
| `0.stp` | 1 ／ 448 | 圆锥 1、圆柱 391、平面 8、圆环 48 | 基线 · EXTERNAL_CYLINDER ×9、SHOULDER_FACE ×4 | — |
| `1.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `2.stp` | 2 ／ 10 | 圆柱 6、平面 4 | 不符合单实体识别条件 | — |
| `3.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `4.stp` | 1 ／ 23 | 圆柱 5、平面 18 | 基线 · EXTERNAL_CYLINDER ×3、FACE ×2、RING_GROOVE ×2 | — |
| `5.stp` | 1 ／ 23 | 圆柱 5、平面 18 | 基线 · EXTERNAL_CYLINDER ×3、FACE ×2、RING_GROOVE ×2 | — |
| `6.stp` | 1 ／ 5 | 圆柱 1、平面 2、圆环 2 | 基线 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `7.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 基线 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `8.stp` | 1 ／ 30 | 圆锥 8、圆柱 7、平面 10、圆环 5 | 基线 · CHAMFER ×2、EDGE_CHAMFER ×5、EDGE_FILLET ×5、EXTERNAL_CYLINDER ×6、FACE ×1 | — |
| `9.stp` | 1 ／ 11 | 圆锥 2、圆柱 3、平面 4、圆环 2 | 基线 · CHAMFER ×2、EXTERNAL_CYLINDER ×2、FACE ×2、RING_GROOVE ×1 | — |
| `10.stp` | 1 ／ 36 | 圆锥 2、圆柱 12、拉伸 5、平面 13、圆环 4 | 基线 · CHAMFER ×2、EXTERNAL_CYLINDER ×6、FACE ×2、RING_GROOVE ×1、SHOULDER_FACE ×4 | — |
| `11.stp` | 1 ／ 10 | 圆锥 4、圆柱 4、平面 2 | 基线 · EXTERNAL_CYLINDER ×3、RADIAL_HOLE ×1、SHOULDER_FACE ×2 | — |
| `12.stp` | 1 ／ 4 | 圆柱 1、平面 2、球面 1 | 基线 · EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `13.stp` | 1 ／ 6 | 圆锥 2、圆柱 2、平面 2 | 基线 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2、RADIAL_HOLE ×1 | — |
| `14.stp` | 2 ／ 8 | 样条 1、圆柱 3、平面 4 | 不符合单实体识别条件 | — |
| `15.stp` | 1 ／ 51 | 圆柱 25、平面 26 | 基线 · EXTERNAL_CYLINDER ×13、FACE ×2、SHOULDER_FACE ×12、STEPPED_SHAFT ×1 | — |
| `16.stp` | 1 ／ 153 | 样条 12、圆柱 61、平面 26、圆环 54 | 基线 · 未判定主轴 | — |
| `17.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 基线 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `18.stp` | 1 ／ 67 | 样条 3、圆锥 6、圆柱 34、平面 16、圆环 8 | 基线 · CHAMFER ×1、EDGE_CHAMFER ×1、EDGE_FILLET ×6、EXTERNAL_CYLINDER ×21、FACE ×1、SHOULDER_FACE ×1 | — |
| `19.stp` | 1 ／ 27 | 圆柱 6、平面 14、圆环 7 | 基线 · EDGE_FILLET ×1、EXTERNAL_CYLINDER ×5、FACE ×2、SHOULDER_FACE ×2 | — |
| `20.stp` | 1 ／ 28 | 圆柱 1、平面 27 | 基线 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×5、EXTERNAL_CYLINDER ×1、FACE ×2、FLAT ×10 | — |
| `21.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 基线 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `22.stp` | 1 ／ 47 | 样条 6、圆柱 35、平面 6 | 基线 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `23.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `24.stp` | 1 ／ 26 | 样条 3、圆柱 18、平面 4、圆环 1 | 基线 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `25.stp` | 1 ／ 45 | 样条 6、圆柱 31、平面 8 | 基线 · EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_AXIAL_BORE ×2、STEPPED_SHAFT ×1 | — |
| `26.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 基线 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `27.stp` | 1 ／ 19 | 圆锥 5、圆柱 3、平面 11 | 基线 · CHAMFER ×2、EXTERNAL_CYLINDER ×2、SHOULDER_FACE ×1 | 新规则命中锥底盲孔，Ø6.8，圆柱段深 30 mm，总深 32.043 mm，顶角 118°。 |
| `28.stp` | 1 ／ 21 | 圆锥 6、圆柱 4、平面 11 | 基线 · CHAMFER ×2、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | 孔径 Ø6.8，孔口 Ø8.05，孔口锥面深 0.625 mm、锥角 90°。孔轴相对系统识别的主轴偏置 0.439 mm，保留 H07 图纸核对。 |
| `29.stp` | 1 ／ 18 | 圆锥 1、圆柱 7、平面 10 | 基线 · EXTERNAL_CYLINDER ×3、FACE ×1、SHOULDER_FACE ×2 | 新规则命中锥底盲孔，Ø5，圆柱段深 14.986 mm，总深 16.488 mm，顶角 118°。 |
| `30.stp` | 1 ／ 6 | 平面 6 | 基线 · 未判定主轴 | — |
| `31.stp` | 1 ／ 12 | 圆锥 2、圆柱 1、平面 9 | 基线 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `32.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 基线 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `33.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 基线 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `34.stp` | 1 ／ 96 | 圆锥 4、圆柱 71、平面 21 | 基线 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、CHAMFER ×2、EXTERNAL_CYLINDER ×10、FACE ×2、FLAT ×4、SHOULDER_FACE ×3 | — |
| `35.stp` | 1 ／ 51 | 圆柱 25、平面 26 | 基线 · EXTERNAL_CYLINDER ×13、FACE ×2、SHOULDER_FACE ×12、STEPPED_SHAFT ×1 | — |
| `36.stp` | 1 ／ 26 | 圆锥 3、圆柱 8、平面 13、圆环 2 | 基线 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、CHAMFER ×2、EXTERNAL_CYLINDER ×7、FACE ×2、FLAT ×2、RADIAL_HOLE ×1、SHOULDER_FACE ×6 | — |
| `37.stp` | 1 ／ 25 | 样条 3、圆锥 3、圆柱 13、平面 5、圆环 1 | 基线 · CHAMFER ×2、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×13、FACE ×2 | — |
| `38.stp` | 1 ／ 26 | 圆柱 12、平面 6、球面 8 | 基线 · EXTERNAL_CYLINDER ×1 | — |
| `39.stp` | 1 ／ 182 | 样条 30、圆柱 68、平面 41、圆环 43 | 系统拒绝（UNSUPPORTED_MODEL） | — |
| `40.stp` | 1 ／ 90 | 圆柱 35、平面 36、圆环 19 | 基线 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `41.stp` | 1 ／ 7 | 圆锥 3、圆柱 2、平面 2 | 基线 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `42.stp` | 1 ／ 117 | 圆柱 39、平面 52、圆环 26 | 基线 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×4、FACE ×2、SHOULDER_FACE ×1 | — |
| `43.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 基线 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `44.stp` | 1 ／ 31 | 圆柱 10、平面 21 | 基线 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×12、EXTERNAL_CYLINDER ×2、FACE ×1、FLAT ×12、SHOULDER_FACE ×1 | — |
| `45.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `46.stp` | 1 ／ 9 | 圆柱 4、平面 5 | 基线 · EXTERNAL_CYLINDER ×3、FACE ×1、SHOULDER_FACE ×2 | — |
| `47.stp` | 1 ／ 10 | 圆柱 6、平面 4 | 基线 · EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `48.stp` | 1 ／ 8 | 圆锥 4、圆柱 2、平面 2 | 基线 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `49.stp` | 1 ／ 155 | 圆柱 67、平面 18、球面 36、圆环 34 | 基线 · EDGE_FILLET ×32、EXTERNAL_CYLINDER ×1 | — |
| `50.stp` | 1 ／ 12 | 圆柱 4、平面 8 | 基线 · EXTERNAL_CYLINDER ×2、FACE ×2 | — |
| `51.stp` | 1 ／ 104 | 圆锥 5、圆柱 51、平面 48 | 基线 · CHAMFER ×2、EXTERNAL_CONE ×1、EXTERNAL_CYLINDER ×10、FACE ×1、RING_GROOVE ×2、ROUND_KEYWAY ×7、SHOULDER_FACE ×6 | — |
| `52.stp` | 1 ／ 155 | 圆柱 67、平面 18、球面 36、圆环 34 | 基线 · EDGE_FILLET ×32、EXTERNAL_CYLINDER ×1 | — |
| `53.stp` | 1 ／ 112 | 圆锥 15、圆柱 53、平面 35、圆环 9 | 基线 · EDGE_CHAMFER ×5、EDGE_FILLET ×8、EXTERNAL_CYLINDER ×6、FACE ×2、RING_GROOVE ×1、SHOULDER_FACE ×1、STEPPED_AXIAL_BORE ×1 | — |
| `54.stp` | 2 ／ 8 | 样条 1、圆柱 3、平面 4 | 不符合单实体识别条件 | — |
| `55.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `56.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `57.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `58.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `59.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `60.stp` | 36 ／ 676 | 样条 28、圆锥 36、圆柱 302、平面 160、球面 8、圆环 142 | 不符合单实体识别条件 | — |
| `61.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `62.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `63.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `64.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `65.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `66.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `67.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `68.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `69.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `70.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `71.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `72.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `73.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `74.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `75.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `76.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `77.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `78.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `79.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `80.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `81.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `82.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `83.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `84.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `85.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `86.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `87.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `88.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `89.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `90.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `91.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `92.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `93.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `94.stp` | 1 ／ 17 | 圆柱 6、平面 7、圆环 4 | 基线 · EDGE_FILLET ×2、EXTERNAL_CYLINDER ×3、FACE ×2 | — |
| `95.stp` | 5 ／ 84 | 样条 31、圆锥 4、圆柱 14、平面 24、球面 4、圆环 7 | 不符合单实体识别条件 | — |
| `96.stp` | 1 ／ 90 | 圆柱 35、平面 36、圆环 19 | 基线 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `97.stp` | 1 ／ 1255 | 样条 138、圆锥 16、圆柱 267、平面 684、球面 44、圆环 106 | 精确识别超时，保留 B-Rep 结果 | — |
| `98.stp` | 1 ／ 102 | 样条 21、圆锥 6、圆柱 70、平面 5 | 基线 · EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×60、RADIAL_HOLE ×1 | — |
| `99.stp` | 1 ／ 33 | 样条 3、圆锥 3、圆柱 23、平面 4 | 基线 · EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×22、FACE ×1 | — |
| `100.stp` | 1 ／ 31 | 圆柱 10、平面 21 | 基线 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×12、EXTERNAL_CYLINDER ×2、FACE ×1、FLAT ×12、SHOULDER_FACE ×1 | — |
| `101.stp` | 1 ／ 59 | 样条 48、圆柱 9、平面 2 | 基线 · EXTERNAL_CYLINDER ×1 | — |
| `102.stp` | 2 ／ 90 | 样条 21、圆柱 49、平面 20 | 不符合单实体识别条件 | — |
| `103.stp` | 36 ／ 1237 | 样条 44、圆锥 214、圆柱 701、平面 240、圆环 38 | 不符合单实体识别条件 | — |
| `104.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `105.stp` | 1 ／ 67 | 圆锥 20、圆柱 28、平面 15、圆环 4 | 基线 · CHAMFER ×2、EDGE_CHAMFER ×6、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×9、FACE ×2、RADIAL_HOLE ×2、RING_GROOVE ×2、ROUND_KEYWAY ×1、SHOULDER_FACE ×2 | — |
| `106.stp` | 1 ／ 6 | 圆柱 4、平面 2 | 基线 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `107.stp` | 1 ／ 63 | 圆锥 1、圆柱 37、平面 25 | 基线 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、CHAMFER ×1、ECCENTRIC_JOURNAL ×2、EXTERNAL_CYLINDER ×8、FACE ×2、FLAT ×2、SHOULDER_FACE ×6 | — |
| `108.stp` | 1 ／ 77 | 圆锥 2、圆柱 50、平面 25 | 基线 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、CHAMFER ×1、ECCENTRIC_JOURNAL ×2、EXTERNAL_CYLINDER ×8、FACE ×2、FLAT ×2、SHOULDER_FACE ×6 | — |
| `109.stp` | 1 ／ 14 | 圆锥 2、圆柱 3、平面 9 | 基线 · CHAMFER ×1、EXTERNAL_CYLINDER ×3、FACE ×1、FLAT ×3、SHOULDER_FACE ×1 | — |
| `110.stp` | 1 ／ 19 | 圆锥 2、圆柱 5、平面 12 | 基线 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、CHAMFER ×2、EXTERNAL_CYLINDER ×3、FACE ×2、FLAT ×2、RING_GROOVE ×2 | — |
| `111.stp` | 1 ／ 10 | 圆锥 4、圆柱 3、平面 2、圆环 1 | 定向复验 · AXIAL_CONICAL_BLIND_HOLE ×1、CHAMFER ×2、EXTERNAL_CYLINDER ×2、FACE ×2 | 带同轴扩径锥面的盲孔 1 处。孔口 Ø3.8／90°／深 0.25 mm。 |
| `112.stp` | 1 ／ 155 | 圆柱 67、平面 18、球面 36、圆环 34 | 基线 · EDGE_FILLET ×32、EXTERNAL_CYLINDER ×2 | — |
| `113.stp` | 3 ／ 41 | 圆锥 10、圆柱 19、平面 9、圆环 3 | 不符合单实体识别条件 | — |
| `114.stp` | 1 ／ 18 | 样条 6、圆锥 2、圆柱 3、平面 3、圆环 4 | 基线 · EDGE_FILLET ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `115.stp` | 1 ／ 5 | 圆柱 1、平面 2、圆环 2 | 基线 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `116.stp` | 1 ／ 5 | 圆柱 1、平面 2、圆环 2 | 基线 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `117.stp` | 1 ／ 26 | 样条 6、圆柱 8、平面 4、球面 4、圆环 4 | 基线 · EDGE_FILLET ×4、EXTERNAL_CYLINDER ×1 | — |
| `118.stp` | 1 ／ 81 | 圆锥 4、圆柱 33、平面 14、球面 8、圆环 22 | 基线 · EDGE_FILLET ×20、EXTERNAL_CYLINDER ×7、FACE ×2 | — |
| `119.stp` | 1 ／ 101 | 样条 7、圆柱 89、平面 5 | 基线 · EXTERNAL_CYLINDER ×19、STEPPED_AXIAL_BORE ×1 | — |
| `120.stp` | 1 ／ 45 | 圆锥 4、圆柱 32、平面 9 | 基线 · EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×3 | — |
| `121.stp` | 1 ／ 188 | 样条 20、圆锥 8、圆柱 77、平面 51、圆环 32 | 基线 · CHAMFER ×1、EDGE_FILLET ×5、EXTERNAL_CYLINDER ×17、FACE ×1、RING_GROOVE ×2、SHOULDER_FACE ×2 | — |
| `122.stp` | 1 ／ 172 | 样条 24、圆柱 74、平面 26、圆环 48 | 基线 · 未判定主轴 | — |
| `123.stp` | 13 ／ 234 | 圆锥 4、圆柱 99、平面 99、球面 14、圆环 18 | 不符合单实体识别条件 | — |
| `124.stp` | 1 ／ 317 | 样条 144、圆锥 52、圆柱 42、平面 55、圆环 24 | 基线 · EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×18 | — |
| `125.stp` | 1 ／ 354 | 样条 69、圆锥 40、圆柱 137、平面 39、圆环 69 | 精确识别超时，保留 B-Rep 结果 | — |
| `126.stp` | 1 ／ 691 | 样条 228、圆锥 43、圆柱 196、平面 107、圆环 117 | 精确识别超时，保留 B-Rep 结果 | — |
| `127.stp` | 1 ／ 87 | 样条 72、圆柱 13、平面 2 | 基线 · EXTERNAL_CYLINDER ×1 | — |
| `128.stp` | 1 ／ 211 | 圆锥 10、圆柱 84、拉伸 4、平面 53、圆环 60 | 基线 · CHAMFER ×2、EDGE_CHAMFER ×3、EDGE_FILLET ×34、EXTERNAL_CYLINDER ×18、FACE ×2、SHOULDER_FACE ×1 | — |
| `129.stp` | 1 ／ 22 | 圆锥 3、圆柱 12、平面 7 | 基线 · EDGE_CHAMFER ×3、EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×4 | — |
| `130.stp` | 1 ／ 139 | 圆锥 43、圆柱 78、平面 16、圆环 2 | 基线 · CHAMFER ×1、EDGE_CHAMFER ×42、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×2 | — |
| `131.stp` | 1 ／ 42 | 圆锥 6、圆柱 21、平面 15 | 基线 · CHAMFER ×2、EXTERNAL_CYLINDER ×4、FACE ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `132.stp` | 1 ／ 64 | 圆锥 6、圆柱 17、平面 36、圆环 5 | 基线 · CHAMFER ×2、EDGE_CHAMFER ×4、EDGE_FILLET ×5、EXTERNAL_CYLINDER ×7、FACE ×2 | — |
| `133.stp` | 1 ／ 141 | 圆锥 67、圆柱 52、平面 13、圆环 9 | 基线 · CHAMFER ×2、EDGE_CHAMFER ×20、EDGE_FILLET ×3、EXTERNAL_CYLINDER ×9、FACE ×1、RING_GROOVE ×1、SHOULDER_FACE ×2、STEPPED_AXIAL_BORE ×2 | — |
| `134.stp` | 1 ／ 58 | 圆柱 32、平面 26 | 基线 · EXTERNAL_CYLINDER ×13、FACE ×2、SHOULDER_FACE ×12、STEPPED_SHAFT ×1 | — |
| `135.stp` | 2 ／ 24 | 圆柱 18、平面 6 | 不符合单实体识别条件 | — |
| `136.stp` | 1 ／ 198 | 圆柱 28、拉伸 168、平面 2 | 基线 · EXTERNAL_CYLINDER ×1 | — |
| `137.stp` | 63 ／ 1234 | 圆锥 443、圆柱 234、平面 519、球面 20、圆环 18 | 不符合单实体识别条件 | — |
| `138.stp` | 1 ／ 114 | 样条 24、圆锥 4、圆柱 54、平面 32 | 基线 · CHAMFER ×2、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×2 | — |
| `139.stp` | 1 ／ 198 | 圆锥 6、圆柱 143、平面 49 | 基线 · ECCENTRIC_JOURNAL ×2、EDGE_CHAMFER ×6、EXTERNAL_CYLINDER ×1 | — |
| `140.stp` | 1 ／ 72 | 样条 6、圆柱 58、平面 8 | 精确识别超时，保留 B-Rep 结果 | — |
| `141.stp` | 4 ／ 18 | 圆柱 10、平面 8 | 不符合单实体识别条件 | — |
| `142.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 基线 · EXTERNAL_CYLINDER ×2 | — |
| `143.stp` | 1 ／ 431 | 圆柱 262、平面 151、圆环 18 | 精确识别超时，保留 B-Rep 结果 | — |
| `144.stp` | 9 ／ 59 | 圆柱 19、平面 40 | 不符合单实体识别条件 | — |
| `145.stp` | 1 ／ 660 | 样条 53、圆锥 13、圆柱 247、平面 80、球面 2、圆环 265 | 精确识别超时，保留 B-Rep 结果 | — |
| `146.stp` | 1 ／ 429 | 圆锥 219、圆柱 110、平面 100 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×157、EXTERNAL_CYLINDER ×6、FACE ×2 | — |
| `147.stp` | 13 ／ 687 | 样条 32、圆柱 285、平面 150、圆环 220 | 不符合单实体识别条件 | — |
| `148.stp` | 1 ／ 53 | 样条 2、圆锥 20、圆柱 18、平面 7、圆环 6 | 续跑 · AXIAL_CONICAL_BLIND_HOLE ×2、CHAMFER ×2、EDGE_CHAMFER ×3、EDGE_FILLET ×3、EXTERNAL_CYLINDER ×5、FACE ×2、RADIAL_HOLE ×1、RING_GROOVE ×1 | — |
| `149.stp` | 1 ／ 140 | 圆锥 3、圆柱 127、平面 10 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×7、FACE ×2、ROUND_KEYWAY ×1、SHOULDER_FACE ×2 | — |
| `150.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `151.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `152.stp` | 1 ／ 54 | 圆锥 17、圆柱 19、平面 14、圆环 4 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×6、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×8、FACE ×1 | — |
| `153.stp` | 1 ／ 126 | 样条 44、圆锥 16、圆柱 34、平面 28、回转 4 | 续跑 · EDGE_CHAMFER ×10、EXTERNAL_CYLINDER ×3 | — |
| `154.stp` | 1 ／ 111 | 圆锥 16、圆柱 42、平面 25、圆环 28 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×6、EDGE_FILLET ×6、EXTERNAL_CYLINDER ×14、FACE ×2、RING_GROOVE ×4、SHOULDER_FACE ×3 | — |
| `155.stp` | 1 ／ 136 | 圆柱 62、平面 36、圆环 38 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `156.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `157.stp` | 1 ／ 18 | 圆锥 4、圆柱 6、平面 4、圆环 4 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×2、FACE ×2、RING_GROOVE ×1 | — |
| `158.stp` | 1 ／ 275 | 圆柱 136、平面 7、圆环 132 | 精确识别超时，保留 B-Rep 结果 | — |
| `159.stp` | 1 ／ 153 | 圆柱 84、平面 69 | 续跑 · ECCENTRIC_JOURNAL ×1、EXTERNAL_CYLINDER ×39、FACE ×2、RING_GROOVE ×2、SHOULDER_FACE ×36 | — |
| `160.stp` | 1 ／ 286 | 样条 44、圆锥 27、圆柱 55、平面 92、圆环 68 | 精确识别超时，保留 B-Rep 结果 | — |
| `161.stp` | 1 ／ 46 | 圆锥 9、圆柱 14、平面 18、圆环 5 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×5、EDGE_FILLET ×5、EXTERNAL_CYLINDER ×9、FACE ×1、RING_GROOVE ×1、ROUND_KEYWAY ×1 | — |
| `162.stp` | 1 ／ 11 | 圆锥 3、圆柱 2、平面 6 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `163.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `164.stp` | 1 ／ 4 | 圆锥 2、平面 2 | 更新后 · 未判定主轴 | — |
| `165.stp` | 13 ／ 266 | 圆柱 106、平面 60、回转 4、圆环 96 | 不符合单实体识别条件 | — |
| `166.stp` | 1 ／ 180 | 样条 82、圆锥 8、圆柱 20、平面 66、圆环 4 | 精确识别超时，保留 B-Rep 结果 | — |
| `167.stp` | 1 ／ 24 | 圆锥 8、圆柱 10、平面 6 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×5、FACE ×2、SHOULDER_FACE ×2 | — |
| `168.stp` | 1 ／ 258 | 圆锥 42、圆柱 156、平面 60 | 精确识别超时，保留 B-Rep 结果 | — |
| `169.stp` | 35 ／ 904 | 圆锥 14、圆柱 652、平面 36、球面 24、圆环 178 | 不符合单实体识别条件 | — |
| `170.stp` | 1 ／ 88 | 圆锥 24、圆柱 30、平面 10、圆环 24 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×4、EDGE_FILLET ×6、EXTERNAL_CYLINDER ×11、FACE ×2、RING_GROOVE ×2、SHOULDER_FACE ×2 | — |
| `171.stp` | 1 ／ 140 | 圆锥 43、圆柱 32、平面 35、圆环 30 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×13、EDGE_FILLET ×12、EXTERNAL_CYLINDER ×6、SHOULDER_FACE ×4、STEPPED_AXIAL_BORE ×1 | — |
| `172.stp` | 1 ／ 35 | 圆锥 6、圆柱 14、平面 13、圆环 2 | 更新后 · EDGE_CHAMFER ×3、EDGE_FILLET ×1、EXTERNAL_CYLINDER ×3、FACE ×1、SHOULDER_FACE ×1 | — |
| `173.stp` | 29 ／ 943 | 样条 16、圆锥 56、圆柱 482、拉伸 12、平面 345、圆环 32 | 不符合单实体识别条件 | — |
| `174.stp` | 1 ／ 68 | 样条 6、圆锥 8、圆柱 22、平面 20、圆环 12 | 续跑 · EDGE_CHAMFER ×6、EXTERNAL_CONE ×1、EXTERNAL_CYLINDER ×4、FACE ×1 | — |
| `175.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `176.stp` | 2 ／ 136 | 样条 1、圆锥 16、圆柱 44、平面 51、圆环 24 | 不符合单实体识别条件 | — |
| `177.stp` | 1 ／ 64 | 圆锥 8、圆柱 12、平面 26、圆环 18 | 更新后 · EDGE_CHAMFER ×6、EDGE_FILLET ×2、EXTERNAL_CONE ×1、EXTERNAL_CYLINDER ×3、FACE ×1 | — |
| `178.stp` | 1 ／ 96 | 圆柱 52、平面 44 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×4、AXIAL_BLIND_HOLE ×1、EXTERNAL_CYLINDER ×19、FACE ×2、FLAT ×4、SHOULDER_FACE ×18、STEPPED_SHAFT ×1 | — |
| `179.stp` | 2 ／ 17 | 圆锥 5、圆柱 4、平面 8 | 不符合单实体识别条件 | — |
| `180.stp` | 5 ／ 49 | 圆柱 19、平面 30 | 不符合单实体识别条件 | — |
| `181.stp` | 29 ／ 777 | 样条 40、圆锥 36、圆柱 288、平面 401、圆环 12 | 不符合单实体识别条件 | — |
| `182.stp` | 3 ／ 142 | 圆锥 85、圆柱 49、平面 8 | 不符合单实体识别条件 | — |
| `183.stp` | 2 ／ 432 | 圆锥 95、圆柱 169、平面 144、球面 2、圆环 22 | 不符合单实体识别条件 | — |
| `184.stp` | 1 ／ 165 | 圆锥 7、圆柱 84、平面 54、球面 2、圆环 18 | 精确识别超时，保留 B-Rep 结果 | — |
| `185.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `186.stp` | 1 ／ 12 | 圆锥 1、圆柱 5、平面 6 | 更新后 · EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×5、FACE ×2、SHOULDER_FACE ×3 | — |
| `187.stp` | 1 ／ 33 | 圆锥 4、圆柱 12、平面 17 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、CHAMFER ×2、EXTERNAL_CYLINDER ×5、FACE ×2、FLAT ×4、RING_GROOVE ×1、SHOULDER_FACE ×3 | — |
| `188.stp` | 1 ／ 16 | 圆柱 10、平面 6 | 更新后 · EXTERNAL_CYLINDER ×5、FACE ×2、SHOULDER_FACE ×4、STEPPED_SHAFT ×1 | — |
| `189.stp` | 1 ／ 12 | 圆锥 1、圆柱 4、平面 7 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×2、FACE ×1、RING_GROOVE ×1 | — |
| `190.stp` | 1 ／ 65 | 圆锥 3、圆柱 26、平面 23、圆环 13 | 更新后 · CHAMFER ×2、EDGE_FILLET ×3、EXTERNAL_CYLINDER ×7、FACE ×1、RING_GROOVE ×1、ROUND_KEYWAY ×2、SHOULDER_FACE ×3 | — |
| `191.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `192.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `193.stp` | 1 ／ 18 | 圆柱 4、平面 6、圆环 8 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `194.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `195.stp` | 6 ／ 154 | 圆锥 16、圆柱 64、平面 58、圆环 16 | 不符合单实体识别条件 | — |
| `196.stp` | 1 ／ 165 | 圆锥 16、圆柱 84、平面 65 | 续跑 · ECCENTRIC_JOURNAL ×4、EDGE_CHAMFER ×4、EXTERNAL_CYLINDER ×17、FACE ×2、SHOULDER_FACE ×13 | — |
| `197.stp` | 1 ／ 63 | 圆锥 6、圆柱 34、平面 23 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×16、FACE ×1、FLAT ×2、RING_GROOVE ×7、SHOULDER_FACE ×3 | — |
| `198.stp` | 100 ／ 2737 | 样条 135、圆锥 607、圆柱 579、平面 1071、球面 6、圆环 339 | 不符合单实体识别条件 | — |
| `199.stp` | 1 ／ 34 | 圆锥 20、圆柱 8、平面 6 | 更新后 · CHAMFER ×1、EDGE_CHAMFER ×3、EXTERNAL_CYLINDER ×4、FACE ×1 | — |
| `200.stp` | 1 ／ 208 | 圆锥 40、圆柱 48、拉伸 24、平面 35、回转 24、圆环 37 | 精确识别超时，保留 B-Rep 结果 | — |
| `201.stp` | 1 ／ 57 | 圆锥 9、圆柱 18、平面 30 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_AXIAL_BORE ×1、STEPPED_SHAFT ×1 | — |
| `202.stp` | 1 ／ 365 | 圆锥 6、圆柱 177、平面 180、圆环 2 | 精确识别超时，保留 B-Rep 结果 | — |
| `203.stp` | 1 ／ 74 | 样条 8、圆柱 36、平面 14、球面 16 | 续跑 · EXTERNAL_CYLINDER ×1 | — |
| `204.stp` | 1 ／ 57 | 样条 3、圆锥 10、圆柱 27、平面 13、圆环 4 | 精确识别超时，保留 B-Rep 结果 | — |
| `205.stp` | 32 ／ 921 | 样条 95、圆锥 96、圆柱 252、平面 471、圆环 7 | 不符合单实体识别条件 | — |
| `206.stp` | 1 ／ 45 | 样条 4、圆锥 2、圆柱 10、平面 23、圆环 6 | 续跑 · CHAMFER ×2、EDGE_FILLET ×4、EXTERNAL_CYLINDER ×8、FACE ×2、ROUND_KEYWAY ×1 | — |
| `207.stp` | 1 ／ 206 | 样条 2、圆锥 20、圆柱 99、平面 85 | 精确识别超时，保留 B-Rep 结果 | — |
| `208.stp` | 19 ／ 1087 | 样条 78、圆锥 66、圆柱 467、平面 266、球面 24、圆环 186 | 不符合单实体识别条件 | — |
| `209.stp` | 1 ／ 15 | 圆柱 6、平面 9 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×3、FACE ×2、FLAT ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `210.stp` | 1 ／ 16 | 圆柱 8、平面 8 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×2、FACE ×1、FLAT ×2、INTERSECTING_OIL_HOLES ×1、SHOULDER_FACE ×1 | — |
| `211.stp` | 1 ／ 29 | 圆柱 12、平面 7、圆环 10 | 更新后 · EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×5 | — |
| `212.stp` | 1 ／ 92 | 样条 10、圆锥 5、圆柱 61、平面 15、圆环 1 | 精确识别超时，保留 B-Rep 结果 | — |
| `213.stp` | 2 ／ 183 | 样条 75、圆锥 20、圆柱 54、平面 16、圆环 18 | 不符合单实体识别条件 | — |
| `214.stp` | 1 ／ 10 | 圆柱 6、平面 4 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `215.stp` | 1 ／ 299 | 样条 6、圆锥 2、圆柱 125、平面 50、球面 24、圆环 92 | 精确识别超时，保留 B-Rep 结果 | — |
| `216.stp` | 1 ／ 38 | 圆锥 3、圆柱 18、平面 16、圆环 1 | 更新后 · CHAMFER ×2、ECCENTRIC_JOURNAL ×1、EDGE_FILLET ×1、EXTERNAL_CYLINDER ×5、FACE ×1、SHOULDER_FACE ×2 | — |
| `217.stp` | 23 ／ 500 | 样条 80、圆锥 6、圆柱 192、平面 190、球面 32 | 不符合单实体识别条件 | — |
| `218.stp` | 60 ／ 1434 | 圆锥 225、圆柱 387、平面 510、球面 102、圆环 210 | 不符合单实体识别条件 | — |
| `219.stp` | 10 ／ 1084 | 样条 426、圆锥 48、圆柱 290、平面 220、球面 16、圆环 84 | 不符合单实体识别条件 | — |
| `220.stp` | 1 ／ 170 | 样条 112、圆柱 28、平面 30 | 续跑 · EXTERNAL_CYLINDER ×1 | — |
| `221.stp` | 1 ／ 368 | 样条 72、圆锥 69、圆柱 171、平面 42、圆环 14 | 精确识别超时，保留 B-Rep 结果 | — |
| `222.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×1 | — |
| `223.stp` | 1 ／ 112 | 圆柱 60、平面 18、圆环 34 | 续跑 · EDGE_FILLET ×16、EXTERNAL_CYLINDER ×17、FACE ×2 | — |
| `224.stp` | 1 ／ 291 | 样条 54、圆锥 2、圆柱 76、平面 159 | 精确识别超时，保留 B-Rep 结果 | — |
| `225.stp` | 1 ／ 190 | 圆锥 4、圆柱 108、平面 78 | 精确识别超时，保留 B-Rep 结果 | — |
| `226.stp` | 1 ／ 18 | 圆柱 8、平面 10 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `227.stp` | 40 ／ 1068 | 样条 168、圆锥 8、圆柱 400、平面 211、球面 60、圆环 221 | 不符合单实体识别条件 | — |
| `228.stp` | 1 ／ 156 | 样条 132、圆柱 22、平面 2 | 续跑 · EXTERNAL_CYLINDER ×1 | — |
| `229.stp` | 1 ／ 138 | 样条 28、圆柱 52、平面 32、圆环 26 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EDGE_FILLET ×12、EXTERNAL_CYLINDER ×12、FACE ×2、FLAT ×2、RADIAL_HOLE ×7、SHOULDER_FACE ×2 | — |
| `230.stp` | 11 ／ 640 | 圆柱 390、拉伸 4、平面 158、圆环 88 | 不符合单实体识别条件 | — |
| `231.stp` | 1 ／ 54 | 圆柱 32、平面 22 | 更新后 · ECCENTRIC_JOURNAL ×2、EXTERNAL_CYLINDER ×13、FACE ×2、SHOULDER_FACE ×10 | — |
| `232.stp` | 1 ／ 41 | 圆锥 10、圆柱 14、平面 13、圆环 4 | 定向复验 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、AXIAL_CONICAL_BLIND_HOLE ×2、CHAMFER ×2、EDGE_CHAMFER ×2、EDGE_FILLET ×4、EXTERNAL_CYLINDER ×6、FACE ×2、FLAT ×4、RADIAL_HOLE ×1、ROUND_KEYWAY ×1、SHOULDER_FACE ×1 | 带同轴扩径锥面的盲孔 2 处。孔口 Ø8.5／60°／深 3.897 mm、孔口 Ø8.5／60°／深 3.897 mm。顶尖定位用途收录为 H12 图纸核对候选。 |
| `233.stp` | 1 ／ 18 | 圆柱 4、平面 6、圆环 8 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `234.stp` | 1 ／ 18 | 圆柱 4、平面 6、圆环 8 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `235.stp` | 1 ／ 18 | 圆柱 4、平面 6、圆环 8 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `236.stp` | 1 ／ 100 | 样条 24、圆锥 3、圆柱 26、平面 24、圆环 23 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EDGE_FILLET ×21、EXTERNAL_CYLINDER ×8、FACE ×1、FLAT ×2、SHOULDER_FACE ×1 | — |
| `237.stp` | 1 ／ 172 | 样条 24、圆柱 74、平面 26、圆环 48 | 精确识别超时，保留 B-Rep 结果 | — |
| `238.stp` | 4 ／ 24 | 圆锥 6、圆柱 8、平面 8、球面 2 | 不符合单实体识别条件 | — |
| `239.stp` | 58 ／ 781 | 样条 48、圆锥 192、圆柱 199、平面 246、球面 18、圆环 78 | 不符合单实体识别条件 | — |
| `240.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `241.stp` | 4 ／ 24 | 圆锥 6、圆柱 8、平面 8、球面 2 | 不符合单实体识别条件 | — |
| `242.stp` | 1 ／ 51 | 圆锥 2、圆柱 21、平面 16、圆环 12 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×7、FACE ×1、RING_GROOVE ×2、ROUND_KEYWAY ×1、SHOULDER_FACE ×4 | — |
| `243.stp` | 1 ／ 34 | 圆锥 4、圆柱 15、平面 13、圆环 2 | 更新后 · CHAMFER ×1、EDGE_CHAMFER ×1、EDGE_FILLET ×1、EXTERNAL_CYLINDER ×5、FACE ×1、RING_GROOVE ×1、ROUND_KEYWAY ×1、SHOULDER_FACE ×2 | — |
| `244.stp` | 8 ／ 178 | 样条 2、圆锥 27、圆柱 56、平面 89、圆环 4 | 不符合单实体识别条件 | — |
| `245.stp` | 11 ／ 188 | 圆柱 93、平面 95 | 不符合单实体识别条件 | — |
| `246.stp` | 1 ／ 40 | 圆锥 10、圆柱 13、平面 11、圆环 6 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×3、EDGE_FILLET ×3、EXTERNAL_CYLINDER ×4、FACE ×1 | — |
| `247.stp` | 1 ／ 78 | 圆锥 24、圆柱 25、平面 13、圆环 16 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×4、EDGE_FILLET ×8、EXTERNAL_CYLINDER ×8、FACE ×2、RING_GROOVE ×1 | — |
| `248.stp` | 32 ／ 674 | 样条 24、圆锥 164、圆柱 146、平面 312、球面 4、圆环 24 | 不符合单实体识别条件 | — |
| `249.stp` | 10 ／ 636 | 样条 4、圆锥 148、圆柱 366、平面 106、球面 6、圆环 6 | 不符合单实体识别条件 | — |
| `250.stp` | 1 ／ 228 | 样条 72、圆锥 12、圆柱 52、平面 88、圆环 4 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×4、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×6 | — |
| `251.stp` | 1 ／ 36 | 圆柱 28、平面 8 | 更新后 · AXIAL_BLIND_HOLE ×1、EXTERNAL_CYLINDER ×2、FACE ×1、SHOULDER_FACE ×1 | — |
| `252.stp` | 1 ／ 52 | 圆锥 6、圆柱 26、平面 20 | 更新后 · CHAMFER ×1、EDGE_CHAMFER ×4、EXTERNAL_CYLINDER ×6、FACE ×1、RADIAL_HOLE ×4、RING_GROOVE ×2、ROUND_KEYWAY ×1、SHOULDER_FACE ×3 | — |
| `253.stp` | 1 ／ 175 | 样条 21、圆锥 14、圆柱 57、平面 70、圆环 13 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×10、EDGE_FILLET ×3、EXTERNAL_CYLINDER ×7、FACE ×1、RING_GROOVE ×1 | — |
| `254.stp` | 1 ／ 61 | 圆锥 6、圆柱 20、平面 19、圆环 16 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×1、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×3 | — |
| `255.stp` | 1 ／ 25 | 圆锥 8、圆柱 8、平面 5、圆环 4 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×3、EDGE_FILLET ×1、EXTERNAL_CYLINDER ×5、FACE ×2、SHOULDER_FACE ×1、STEPPED_AXIAL_BORE ×1 | — |
| `256.stp` | 1 ／ 37 | 圆锥 15、圆柱 15、平面 4、圆环 3 | 更新后 · AXIAL_THROUGH_HOLE ×1、CHAMFER ×2、EDGE_CHAMFER ×2、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×6、FACE ×2 | — |
| `257.stp` | 1 ／ 42 | 样条 2、圆柱 29、平面 11 | 续跑 · EXTERNAL_CYLINDER ×25、FACE ×1、SHOULDER_FACE ×2 | — |
| `258.stp` | 1 ／ 14 | 圆锥 2、圆柱 7、平面 3、圆环 2 | 更新后 · COUNTERBORED_HOLE ×1、EXTERNAL_CYLINDER ×5、FACE ×2、ROUND_BOTTOM_ANNULAR_GROOVE ×2、STEPPED_AXIAL_BORE ×1 | T14 圆弧底环槽与 H14 平底沉孔正例。环槽宽 2 mm、深 1 mm，沉孔 Ø30、深 20 mm。 |
| `259.stp` | 1 ／ 11 | 圆锥 3、圆柱 4、平面 4 | 更新后 · EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×2、FACE ×1、SHOULDER_FACE ×1、STEPPED_AXIAL_BORE ×1 | — |
| `260.stp` | 1 ／ 34 | 圆锥 4、圆柱 4、平面 20、圆环 6 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×2、FACE ×2 | — |
| `261.stp` | 1 ／ 109 | 圆柱 88、平面 21 | 续跑 · AXIAL_BLIND_HOLE ×1、ECCENTRIC_JOURNAL ×3、EXTERNAL_CYLINDER ×10、FACE ×1、SHOULDER_FACE ×5 | — |
| `262.stp` | 1 ／ 51 | 圆锥 8、圆柱 24、平面 15、圆环 4 | 定向复验 · AXIAL_CONICAL_BLIND_HOLE ×1、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×7、FACE ×2、RING_GROOVE ×2、ROUND_BOTTOM_ANNULAR_GROOVE ×1、ROUND_KEYWAY ×1、SHOULDER_FACE ×1 | 带同轴扩径锥面的盲孔 1 处。孔口 Ø25／53.085°／深 5 mm。 |
| `263.stp` | 1 ／ 45 | 圆锥 5、圆柱 19、平面 21 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×3、EXTERNAL_CYLINDER ×9、FACE ×2、RING_GROOVE ×1、SHOULDER_FACE ×4 | — |
| `264.stp` | 1 ／ 4 | 样条 2、平面 2 | 续跑 · 未判定主轴 | — |
| `265.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `266.stp` | 1 ／ 1310 | 样条 670、圆锥 284、圆柱 206、平面 56、圆环 94 | 精确识别超时，保留 B-Rep 结果 | — |
| `267.stp` | 1 ／ 78 | 样条 3、圆锥 12、圆柱 48、平面 11、圆环 4 | 精确识别超时，保留 B-Rep 结果 | — |
| `268.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `269.stp` | 3 ／ 186 | 样条 12、圆柱 78、平面 30、圆环 66 | 不符合单实体识别条件 | — |
| `270.stp` | 1 ／ 35 | 样条 3、圆柱 23、平面 5、圆环 4 | 续跑 · 未判定主轴 | — |
| `271.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `272.stp` | 2 ／ 1102 | 样条 25、圆锥 3、圆柱 480、平面 464、球面 108、圆环 22 | 不符合单实体识别条件 | — |
| `273.stp` | 1 ／ 46 | 样条 1、圆锥 9、圆柱 16、平面 13、圆环 7 | 续跑 · AXIAL_CONICAL_BLIND_HOLE ×1、CHAMFER ×2、EDGE_CHAMFER ×5、EDGE_FILLET ×4、EXTERNAL_CYLINDER ×8、FACE ×2、RING_GROOVE ×2、SHOULDER_FACE ×2、STEPPED_AXIAL_BORE ×1 | — |
| `274.stp` | 1 ／ 77 | 圆锥 26、圆柱 13、平面 38 | 续跑 · EDGE_CHAMFER ×24、EXTERNAL_CYLINDER ×2 | — |
| `275.stp` | 33 ／ 4377 | 样条 392、圆锥 223、圆柱 1796、平面 1090、球面 186、圆环 690 | 不符合单实体识别条件 | — |
| `276.stp` | 1 ／ 63 | 圆锥 20、圆柱 18、平面 13、圆环 12 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×4、EDGE_FILLET ×4、EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×1 | — |
| `277.stp` | 4 ／ 280 | 样条 16、圆柱 104、平面 40、圆环 120 | 不符合单实体识别条件 | — |
| `278.stp` | 46 ／ 405 | 样条 90、圆锥 64、圆柱 129、平面 98、圆环 24 | 不符合单实体识别条件 | — |
| `279.stp` | 1 ／ 79 | 样条 3、圆锥 17、圆柱 46、平面 13 | 精确识别超时，保留 B-Rep 结果 | — |
| `280.stp` | 24 ／ 359 | 圆锥 44、圆柱 129、拉伸 72、平面 76、球面 16、圆环 22 | 不符合单实体识别条件 | — |
| `281.stp` | 7 ／ 707 | 样条 125、圆锥 10、圆柱 377、平面 45、球面 52、圆环 98 | 不符合单实体识别条件 | — |
| `282.stp` | 3 ／ 225 | 圆锥 4、圆柱 91、平面 86、圆环 44 | 不符合单实体识别条件 | — |
| `283.stp` | 1 ／ 184 | 样条 12、圆柱 74、平面 26、圆环 72 | 精确识别超时，保留 B-Rep 结果 | — |
| `284.stp` | 1 ／ 93 | 圆柱 71、平面 22 | 续跑 · ECCENTRIC_JOURNAL ×5、EXTERNAL_CYLINDER ×16、FACE ×2、SHOULDER_FACE ×10 | — |
| `285.stp` | 1 ／ 38 | 圆柱 26、平面 12 | 更新后 · EXTERNAL_CYLINDER ×11、FACE ×2、SHOULDER_FACE ×10、STEPPED_SHAFT ×1 | — |
| `286.stp` | 165 ／ 1597 | 样条 51、圆锥 58、圆柱 876、平面 505、球面 73、圆环 34 | 不符合单实体识别条件 | — |
| `287.stp` | 3 ／ 72 | 圆柱 42、平面 30 | 不符合单实体识别条件 | — |
| `288.stp` | 4 ／ 224 | 圆柱 88、平面 40、圆环 96 | 不符合单实体识别条件 | — |
| `289.stp` | 1 ／ 416 | 圆锥 128、圆柱 79、拉伸 120、平面 73、圆环 16 | 精确识别超时，保留 B-Rep 结果 | — |
| `290.stp` | 1 ／ 21 | 样条 2、圆锥 1、圆柱 8、平面 10 | 续跑 · EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×3、FACE ×1、RADIAL_HOLE ×1、SHOULDER_FACE ×1 | — |
| `291.stp` | 1 ／ 414 | 样条 4、圆锥 42、圆柱 133、平面 213、圆环 22 | 精确识别超时，保留 B-Rep 结果 | — |
| `292.stp` | 129 ／ 1750 | 样条 20、圆锥 295、圆柱 439、平面 810、球面 32、圆环 154 | 不符合单实体识别条件 | — |
| `293.stp` | 1 ／ 202 | 样条 32、圆锥 101、圆柱 48、平面 21 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×79、EXTERNAL_CYLINDER ×7、FACE ×1 | — |
| `294.stp` | 1 ／ 146 | 圆柱 115、平面 31 | 续跑 · EXTERNAL_CYLINDER ×11、RADIAL_HOLE ×10 | — |
| `295.stp` | 1 ／ 110 | 圆柱 82、平面 28 | 续跑 · EXTERNAL_CYLINDER ×8、RADIAL_HOLE ×7 | — |
| `296.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×1 | — |
| `297.stp` | 1 ／ 110 | 圆柱 82、平面 28 | 续跑 · EXTERNAL_CYLINDER ×8、RADIAL_HOLE ×7 | — |
| `298.stp` | 1 ／ 62 | 圆柱 38、平面 24 | 更新后 · EXTERNAL_CYLINDER ×4、RADIAL_HOLE ×3 | — |
| `299.stp` | 1 ／ 314 | 圆锥 8、圆柱 67、平面 183、圆环 56 | 精确识别超时，保留 B-Rep 结果 | — |
| `300.stp` | 1 ／ 31 | 圆锥 8、圆柱 16、平面 7 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×6、FACE ×2、RING_GROOVE ×2、SHOULDER_FACE ×1 | — |
| `301.stp` | 1 ／ 359 | 样条 82、圆锥 34、圆柱 91、平面 98、圆环 54 | 精确识别超时，保留 B-Rep 结果 | — |
| `302.stp` | 11 ／ 180 | 圆柱 109、拉伸 12、平面 53、圆环 6 | 不符合单实体识别条件 | — |
| `303.stp` | 1 ／ 29 | 圆锥 10、圆柱 12、平面 7 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×3、EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×2 | — |
| `304.stp` | 1 ／ 473 | 样条 148、圆锥 96、圆柱 82、拉伸 30、平面 43、回转 30、圆环 44 | 精确识别超时，保留 B-Rep 结果 | — |
| `305.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `306.stp` | 5 ／ 488 | 样条 120、圆锥 128、圆柱 108、平面 58、圆环 74 | 不符合单实体识别条件 | — |
| `307.stp` | 1 ／ 175 | 圆柱 92、平面 83 | 续跑 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×27、FACE ×1、SHOULDER_FACE ×24 | — |
| `308.stp` | 4 ／ 192 | 圆柱 56、平面 136 | 不符合单实体识别条件 | — |
| `309.stp` | 1 ／ 113 | 样条 8、圆锥 4、圆柱 50、平面 15、圆环 36 | 续跑 · EDGE_FILLET ×22、EXTERNAL_CYLINDER ×2 | — |
| `310.stp` | 1 ／ 73 | 圆锥 10、圆柱 35、平面 24、回转 4 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、AXIAL_CONICAL_BLIND_HOLE ×1、CHAMFER ×1、EXTERNAL_CYLINDER ×10、FACE ×1、FLAT ×2、RING_GROOVE ×1、SHOULDER_FACE ×4 | 新规则命中锥底盲孔，Ø3.5，圆柱段深 25 mm，总深 26.010 mm，顶角 120°。孔壁与锥底各两片。 |
| `311.stp` | 1 ／ 29 | 圆锥 9、圆柱 8、平面 7、圆环 5 | 更新后 · AXIAL_CONICAL_BLIND_HOLE ×2、CHAMFER ×2、EDGE_CHAMFER ×5、EDGE_FILLET ×5、EXTERNAL_CYLINDER ×6、FACE ×2 | — |
| `312.stp` | 1 ／ 156 | 圆锥 15、圆柱 89、平面 50、圆环 2 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×13、EXTERNAL_CYLINDER ×7、FACE ×1 | — |
| `313.stp` | 1 ／ 148 | 样条 40、圆锥 46、圆柱 51、平面 11 | 精确识别超时，保留 B-Rep 结果 | — |
| `314.stp` | 1 ／ 221 | 圆锥 68、圆柱 52、平面 75、圆环 26 | 精确识别超时，保留 B-Rep 结果 | — |
| `315.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `316.stp` | 2 ／ 49 | 样条 2、圆锥 3、圆柱 29、平面 15 | 不符合单实体识别条件 | — |
| `317.stp` | 13 ／ 248 | 样条 1、圆锥 48、圆柱 67、平面 116、圆环 16 | 不符合单实体识别条件 | — |
| `318.stp` | 1 ／ 8 | 圆柱 2、平面 6 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FACE ×1、FLAT ×2 | — |
| `319.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `320.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `321.stp` | 1 ／ 151 | 圆柱 149、平面 2 | 续跑 · EXTERNAL_CYLINDER ×1 | — |
| `322.stp` | 1 ／ 241 | 圆柱 144、平面 97 | 续跑 · AXIAL_BLIND_HOLE ×2、EXTERNAL_CYLINDER ×41、FACE ×2、RING_GROOVE ×11、SHOULDER_FACE ×29 | — |
| `323.stp` | 1 ／ 39 | 样条 6、圆锥 2、圆柱 10、平面 15、圆环 6 | 续跑 · CHAMFER ×1、EDGE_FILLET ×6、EXTERNAL_CYLINDER ×3、FACE ×2 | — |
| `324.stp` | 1 ／ 9 | 圆柱 6、平面 3 | 更新后 · EXTERNAL_CYLINDER ×2、FACE ×2、RADIAL_HOLE ×1、SHOULDER_FACE ×1、STEPPED_SHAFT ×1 | — |
| `325.stp` | 1 ／ 15 | 圆柱 10、平面 5 | 系统拒绝（UNSUPPORTED_MODEL） | — |
| `326.stp` | 1 ／ 10 | 圆柱 6、平面 4 | 系统拒绝（UNSUPPORTED_MODEL） | — |
| `327.stp` | 1 ／ 195 | 样条 7、圆锥 22、圆柱 110、平面 48、圆环 8 | 精确识别超时，保留 B-Rep 结果 | — |
| `328.stp` | 1 ／ 166 | 样条 18、圆柱 74、平面 26、圆环 48 | 续跑 · 未判定主轴 | — |
| `329.stp` | 1 ／ 14 | 圆锥 8、圆柱 4、平面 2 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `330.stp` | 1 ／ 209 | 样条 5、圆锥 62、圆柱 73、平面 17、圆环 52 | 续跑 · EDGE_CHAMFER ×31、EDGE_FILLET ×35、EXTERNAL_CYLINDER ×8、FACE ×1、SHOULDER_FACE ×1 | — |
| `331.stp` | 2 ／ 156 | 样条 19、圆锥 36、圆柱 65、平面 33、圆环 3 | 不符合单实体识别条件 | — |
| `332.stp` | 5 ／ 225 | 样条 40、圆柱 95、平面 50、圆环 40 | 不符合单实体识别条件 | — |
| `333.stp` | 1 ／ 12 | 圆柱 2、平面 10 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `334.stp` | 1 ／ 7 | 圆柱 3、平面 4 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `335.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `336.stp` | 1 ／ 197 | 样条 13、圆锥 57、圆柱 61、平面 36、圆环 30 | 精确识别超时，保留 B-Rep 结果 | — |
| `337.stp` | 1 ／ 91 | 圆锥 36、圆柱 32、平面 19、圆环 4 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×15、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×3、FACE ×1、RADIAL_HOLE ×6、ROUND_KEYWAY ×3、SHOULDER_FACE ×1 | — |
| `338.stp` | 1 ／ 367 | 圆锥 4、圆柱 318、平面 45 | 精确识别超时，保留 B-Rep 结果 | — |
| `339.stp` | 1 ／ 18 | 样条 5、圆柱 8、平面 5 | 续跑 · EXTERNAL_CYLINDER ×2 | — |
| `340.stp` | 367 ／ 2810 | 样条 230、圆锥 284、圆柱 1064、平面 1085、回转 8、球面 36、圆环 103 | 不符合单实体识别条件 | — |
| `341.stp` | 1 ／ 134 | 圆锥 36、圆柱 53、平面 45 | 续跑 · ECCENTRIC_JOURNAL ×1、EDGE_CHAMFER ×24、EXTERNAL_CYLINDER ×14、SHOULDER_FACE ×6 | — |
| `342.stp` | 1 ／ 148 | 样条 21、圆锥 15、圆柱 20、平面 56、圆环 36 | 续跑 · EDGE_FILLET ×3、EXTERNAL_CYLINDER ×5、FACE ×1、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `343.stp` | 1 ／ 102 | 样条 21、圆锥 6、圆柱 70、平面 5 | 精确识别超时，保留 B-Rep 结果 | — |
| `344.stp` | 1 ／ 186 | 样条 60、圆锥 7、圆柱 53、平面 52、圆环 14 | 续跑 · EDGE_CHAMFER ×6、EDGE_FILLET ×1、EXTERNAL_CYLINDER ×9、SHOULDER_FACE ×4 | — |
| `345.stp` | 2 ／ 150 | 圆锥 1、圆柱 62、平面 87 | 不符合单实体识别条件 | — |
| `346.stp` | 1 ／ 80 | 样条 10、圆锥 8、圆柱 25、平面 37 | 精确识别超时，保留 B-Rep 结果 | — |
| `347.stp` | 1 ／ 121 | 圆锥 2、圆柱 60、平面 29、圆环 30 | 续跑 · CHAMFER ×1、EDGE_FILLET ×15、EXTERNAL_CYLINDER ×22、FACE ×2、SHOULDER_FACE ×6 | — |
| `348.stp` | 1 ／ 69 | 圆柱 25、平面 32、圆环 12 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EDGE_FILLET ×11、EXTERNAL_CYLINDER ×9、FACE ×2、FLAT ×2、SHOULDER_FACE ×3 | — |
| `349.stp` | 145 ／ 3002 | 圆锥 468、圆柱 1344、平面 502、球面 40、圆环 648 | 不符合单实体识别条件 | — |
| `350.stp` | 1 ／ 260 | 样条 24、圆锥 69、圆柱 149、平面 4、圆环 14 | 精确识别超时，保留 B-Rep 结果 | — |
| `351.stp` | 3 ／ 473 | 样条 120、圆柱 333、平面 16、圆环 4 | 不符合单实体识别条件 | — |
| `352.stp` | 1 ／ 6 | 圆锥 2、圆柱 1、平面 3 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1 | — |
| `353.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `354.stp` | 1 ／ 6 | 圆锥 2、圆柱 1、平面 3 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1 | — |
| `355.stp` | 1 ／ 100 | 圆锥 8、圆柱 49、平面 19、球面 4、圆环 20 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×1、EDGE_FILLET ×20、EXTERNAL_CONE ×1、EXTERNAL_CYLINDER ×6、FACE ×2 | — |
| `356.stp` | 1 ／ 85 | 圆锥 12、圆柱 30、平面 32、圆环 11 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×10、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×8、FACE ×1、RING_GROOVE ×1、SHOULDER_FACE ×5 | — |
| `357.stp` | 1 ／ 16 | 圆柱 10、平面 6 | 更新后 · EXTERNAL_CYLINDER ×5、FACE ×2、SHOULDER_FACE ×4、STEPPED_SHAFT ×1 | — |
| `358.stp` | 1 ／ 506 | 圆锥 148、圆柱 193、平面 140、圆环 25 | 精确识别超时，保留 B-Rep 结果 | — |
| `359.stp` | 0 ／ 628 | 样条 24、圆锥 130、圆柱 241、平面 219、圆环 14 | 不符合单实体识别条件 | — |
| `360.stp` | 35 ／ 273 | 圆锥 38、圆柱 112、平面 13、球面 60、圆环 50 | 不符合单实体识别条件 | — |
| `361.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `362.stp` | 35 ／ 273 | 圆锥 38、圆柱 112、平面 13、球面 60、圆环 50 | 不符合单实体识别条件 | — |
| `363.stp` | 1 ／ 53 | 圆柱 43、平面 10 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2 | — |
| `364.stp` | 9 ／ 332 | 样条 4、圆锥 30、圆柱 108、平面 78、球面 4、圆环 108 | 不符合单实体识别条件 | — |
| `365.stp` | 1 ／ 53 | 圆锥 4、圆柱 26、平面 19、圆环 4 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、CHAMFER ×2、EXTERNAL_CYLINDER ×9、FACE ×2、FLAT ×2、RING_GROOVE ×4、SHOULDER_FACE ×4 | — |
| `366.stp` | 1 ／ 293 | 样条 30、圆锥 89、圆柱 93、平面 64、球面 4、圆环 13 | 精确识别超时，保留 B-Rep 结果 | — |
| `367.stp` | 6 ／ 233 | 样条 8、圆锥 26、圆柱 122、平面 65、球面 12 | 不符合单实体识别条件 | — |
| `368.stp` | 1 ／ 109 | 圆锥 16、圆柱 40、平面 25、圆环 28 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×6、EDGE_FILLET ×6、EXTERNAL_CYLINDER ×14、FACE ×2、RING_GROOVE ×4、ROUND_KEYWAY ×2、SHOULDER_FACE ×3 | — |
| `369.stp` | 1 ／ 29 | 圆柱 15、平面 14 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `370.stp` | 1 ／ 101 | 圆锥 18、圆柱 32、平面 21、回转 30 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×10、EXTERNAL_CYLINDER ×5、FACE ×1 | — |
| `371.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `372.stp` | 1 ／ 67 | 圆柱 36、平面 31 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、ECCENTRIC_JOURNAL ×2、EXTERNAL_CYLINDER ×5、FACE ×1、FLAT ×2、SHOULDER_FACE ×3 | — |
| `373.stp` | 10 ／ 1174 | 样条 44、圆锥 42、圆柱 458、平面 452、球面 56、圆环 122 | 不符合单实体识别条件 | — |
| `374.stp` | 1 ／ 11 | 圆锥 1、圆柱 4、平面 6 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、CHAMFER ×1、EXTERNAL_CYLINDER ×3、FACE ×2、FLAT ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `375.stp` | 1 ／ 138 | 样条 34、圆锥 20、圆柱 51、平面 26、圆环 7 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×10、EDGE_FILLET ×6、EXTERNAL_CYLINDER ×7、FACE ×2、SHOULDER_FACE ×1 | — |
| `376.stp` | 1 ／ 219 | 样条 51、圆锥 22、圆柱 36、平面 53、回转 51、圆环 6 | 精确识别超时，保留 B-Rep 结果 | — |
| `377.stp` | 12 ／ 172 | 样条 84、圆锥 16、圆柱 30、平面 42 | 不符合单实体识别条件 | — |
| `378.stp` | 1 ／ 388 | 圆锥 117、圆柱 82、平面 150、圆环 39 | 精确识别超时，保留 B-Rep 结果 | — |
| `379.stp` | 1 ／ 55 | 圆柱 15、平面 40 | 更新后 · EXTERNAL_CYLINDER ×5、FACE ×1、SHOULDER_FACE ×1 | — |
| `380.stp` | 1 ／ 242 | 样条 10、圆锥 55、圆柱 81、平面 60、圆环 36 | 续跑 · AXIAL_CONICAL_BLIND_HOLE ×1、CHAMFER ×1、EDGE_CHAMFER ×19、EDGE_FILLET ×14、EXTERNAL_CYLINDER ×15、FACE ×2、RING_GROOVE ×1、STEPPED_AXIAL_BORE ×1 | — |
| `381.stp` | 1 ／ 192 | 圆锥 34、圆柱 62、拉伸 78、平面 14、圆环 4 | 精确识别超时，保留 B-Rep 结果 | — |
| `382.stp` | 1 ／ 294 | 圆锥 28、圆柱 221、平面 29、圆环 16 | 精确识别超时，保留 B-Rep 结果 | — |
| `383.stp` | 1 ／ 38 | 圆锥 4、圆柱 14、平面 12、圆环 8 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×5、FACE ×2、ROUND_KEYWAY ×2、SHOULDER_FACE ×4 | — |
| `384.stp` | 1 ／ 235 | 样条 86、圆锥 14、圆柱 52、平面 67、圆环 16 | 精确识别超时，保留 B-Rep 结果 | — |
| `385.stp` | 1 ／ 42 | 样条 28、平面 14 | 续跑 · 未判定主轴 | — |
| `386.stp` | 1 ／ 182 | 样条 2、圆锥 21、圆柱 79、平面 57、圆环 23 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×3、EDGE_FILLET ×15、EXTERNAL_CYLINDER ×8、FACE ×2、SHOULDER_FACE ×2、STEPPED_AXIAL_BORE ×2 | — |
| `387.stp` | 1 ／ 20 | 圆柱 10、平面 10 | 更新后 · ECCENTRIC_JOURNAL ×1、EXTERNAL_CYLINDER ×4、FACE ×2、SHOULDER_FACE ×2 | — |
| `388.stp` | 1 ／ 58 | 圆锥 10、圆柱 26、平面 22 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×9、ROUND_KEYWAY ×2、SHOULDER_FACE ×6 | — |
| `389.stp` | 1 ／ 23 | 圆锥 3、圆柱 9、平面 11 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×6、FACE ×2、RING_GROOVE ×1、ROUND_KEYWAY ×1、SHOULDER_FACE ×3 | — |
| `390.stp` | 1 ／ 105 | 样条 4、圆柱 88、平面 11、圆环 2 | 续跑 · 未判定主轴 | — |
| `391.stp` | 6 ／ 101 | 圆锥 14、圆柱 38、平面 49 | 不符合单实体识别条件 | — |
| `392.stp` | 5 ／ 96 | 圆锥 8、圆柱 30、平面 58 | 不符合单实体识别条件 | — |
| `393.stp` | 1 ／ 74 | 圆柱 30、平面 44 | 系统拒绝（UNSUPPORTED_MODEL） | — |
| `394.stp` | 1 ／ 32 | 圆柱 30、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `395.stp` | 1 ／ 24 | 圆锥 4、圆柱 13、平面 7 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `396.stp` | 11 ／ 156 | 圆锥 15、圆柱 53、平面 79、圆环 9 | 不符合单实体识别条件 | — |
| `397.stp` | 3 ／ 310 | 圆锥 13、圆柱 126、平面 169、圆环 2 | 不符合单实体识别条件 | — |
| `398.stp` | 1 ／ 34 | 圆锥 12、圆柱 14、平面 8 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×4、EXTERNAL_CYLINDER ×6、FACE ×2、RING_GROOVE ×1 | — |
| `399.stp` | 13 ／ 271 | 圆锥 84、圆柱 120、平面 67 | 不符合单实体识别条件 | — |
| `400.stp` | 1 ／ 32 | 样条 3、圆锥 7、圆柱 13、平面 9 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×5、EXTERNAL_CYLINDER ×13、FACE ×2 | — |
| `401.stp` | 1 ／ 454 | 样条 100、圆锥 38、圆柱 237、平面 79 | 精确识别超时，保留 B-Rep 结果 | — |
| `402.stp` | 1 ／ 44 | 圆柱 42、平面 2 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `403.stp` | 1 ／ 18 | 圆锥 4、圆柱 11、平面 3 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `404.stp` | 1 ／ 16 | 圆锥 4、圆柱 10、平面 2 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `405.stp` | 1 ／ 334 | 圆锥 56、圆柱 214、平面 58、圆环 6 | 精确识别超时，保留 B-Rep 结果 | — |
| `406.stp` | 1 ／ 334 | 圆锥 56、圆柱 214、平面 58、圆环 6 | 精确识别超时，保留 B-Rep 结果 | — |
| `407.stp` | 1 ／ 19 | 圆柱 8、平面 11 | 更新后 · EXTERNAL_CYLINDER ×4、FACE ×1、ROUND_KEYWAY ×1、SHOULDER_FACE ×3 | — |
| `408.stp` | 3 ／ 311 | 圆锥 8、圆柱 112、平面 189、圆环 2 | 不符合单实体识别条件 | — |
| `409.stp` | 5 ／ 356 | 样条 72、圆锥 79、圆柱 102、平面 80、圆环 23 | 不符合单实体识别条件 | — |
| `410.stp` | 1 ／ 70 | 圆柱 38、平面 32 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、ECCENTRIC_JOURNAL ×4、EXTERNAL_CYLINDER ×9、FACE ×2、FLAT ×2、SHOULDER_FACE ×4 | — |
| `411.stp` | 1 ／ 70 | 圆柱 38、平面 32 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、ECCENTRIC_JOURNAL ×4、EXTERNAL_CYLINDER ×9、FACE ×2、FLAT ×2、SHOULDER_FACE ×4 | — |
| `412.stp` | 1 ／ 44 | 样条 2、圆锥 5、圆柱 9、平面 25、圆环 3 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×2、EDGE_FILLET ×1、EXTERNAL_CYLINDER ×4、FACE ×2、RADIAL_HOLE ×1、SHOULDER_FACE ×1 | — |
| `413.stp` | 1 ／ 101 | 圆锥 4、圆柱 46、平面 35、圆环 16 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×3、EDGE_FILLET ×3、EXTERNAL_CYLINDER ×12、FACE ×2、SHOULDER_FACE ×2 | — |
| `414.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `415.stp` | 1 ／ 7 | 圆柱 1、平面 6 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FACE ×1、FLAT ×2 | — |
| `416.stp` | 14 ／ 116 | 圆柱 54、平面 62 | 不符合单实体识别条件 | — |
| `417.stp` | 1 ／ 5 | 圆柱 2、平面 3 | 更新后 · EXTERNAL_CYLINDER ×2、FACE ×2、SHOULDER_FACE ×1、STEPPED_SHAFT ×1 | — |
| `418.stp` | 1 ／ 19 | 圆柱 8、平面 11 | 更新后 · EXTERNAL_CYLINDER ×5、FACE ×2、RING_GROOVE ×2、SHOULDER_FACE ×2 | — |
| `419.stp` | 1 ／ 90 | 圆锥 1、圆柱 35、平面 36、圆环 18 | 续跑 · CHAMFER ×1、EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `420.stp` | 1 ／ 7 | 圆柱 1、平面 6 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FACE ×1、FLAT ×2 | — |
| `421.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `422.stp` | 1 ／ 86 | 圆锥 2、圆柱 63、平面 21 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、CHAMFER ×2、EXTERNAL_CYLINDER ×10、FACE ×2、FLAT ×4、SHOULDER_FACE ×3 | — |
| `423.stp` | 1 ／ 214 | 样条 8、圆锥 28、圆柱 95、平面 59、圆环 24 | 精确识别超时，保留 B-Rep 结果 | — |
| `424.stp` | 1 ／ 246 | 样条 162、圆锥 41、圆柱 27、平面 10、圆环 6 | 精确识别超时，保留 B-Rep 结果 | — |
| `425.stp` | 1 ／ 54 | 圆锥 12、圆柱 22、平面 18、圆环 2 | 更新后 · ECCENTRIC_JOURNAL ×1、EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2 | — |
| `426.stp` | 1 ／ 99 | 圆柱 86、平面 13 | 续跑 · EXTERNAL_CYLINDER ×8、FACE ×2、RING_GROOVE ×2、SHOULDER_FACE ×2 | — |
| `427.stp` | 1 ／ 11 | 圆柱 1、平面 10 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FLAT ×2 | — |
| `428.stp` | 1 ／ 95 | 圆锥 3、圆柱 79、平面 13 | 续跑 · CHAMFER ×2、EXTERNAL_CYLINDER ×7、FACE ×1、RING_GROOVE ×2、SHOULDER_FACE ×1 | — |
| `429.stp` | 1 ／ 51 | 圆柱 25、平面 26 | 更新后 · EXTERNAL_CYLINDER ×13、FACE ×2、SHOULDER_FACE ×12、STEPPED_SHAFT ×1 | — |
| `430.stp` | 1 ／ 3 | 圆柱 1、球面 2 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `431.stp` | 1 ／ 9 | 圆锥 2、圆柱 1、平面 6 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `432.stp` | 1 ／ 11 | 圆柱 1、平面 10 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `433.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `434.stp` | 1 ／ 11 | 圆柱 1、平面 10 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FLAT ×2 | — |
| `435.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `436.stp` | 1 ／ 7 | 平面 7 | 更新后 · 未判定主轴 | — |
| `437.stp` | 1 ／ 249 | 样条 18、圆柱 113、平面 54、圆环 64 | 精确识别超时，保留 B-Rep 结果 | — |
| `438.stp` | 1 ／ 30 | 圆柱 11、平面 10、圆环 9 | 更新后 · EDGE_FILLET ×8、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `439.stp` | 1 ／ 99 | 圆柱 51、平面 48 | 续跑 · EXTERNAL_CYLINDER ×9、FACE ×2、SHOULDER_FACE ×4 | — |
| `440.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `441.stp` | 1 ／ 17 | 圆柱 5、平面 12 | 更新后 · EXTERNAL_CYLINDER ×4、FACE ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `442.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `443.stp` | 1 ／ 27 | 圆柱 13、平面 14 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `444.stp` | 1 ／ 110 | 圆锥 2、圆柱 94、平面 10、圆环 4 | 续跑 · AXIAL_CONICAL_BLIND_HOLE ×1、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×5、FACE ×1、SHOULDER_FACE ×3 | — |
| `445.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `446.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `447.stp` | 1 ／ 6 | 圆锥 1、圆柱 2、平面 3 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×2、FACE ×2、SHOULDER_FACE ×1、STEPPED_SHAFT ×1 | — |
| `448.stp` | 1 ／ 6 | 圆锥 1、圆柱 2、平面 3 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×2、FACE ×2、SHOULDER_FACE ×1、STEPPED_SHAFT ×1 | — |
| `449.stp` | 1 ／ 82 | 圆柱 27、平面 36、圆环 19 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `450.stp` | 1 ／ 90 | 圆柱 35、平面 36、圆环 19 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `451.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `452.stp` | 1 ／ 15 | 圆柱 5、平面 10 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×4、FACE ×1、FLAT ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `453.stp` | 1 ／ 26 | 圆锥 1、圆柱 5、平面 20 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×3、CHAMFER ×1、EXTERNAL_CYLINDER ×5、FACE ×1、FLAT ×6、SHOULDER_FACE ×4 | — |
| `454.stp` | 1 ／ 15 | 圆柱 5、平面 10 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×4、FACE ×1、FLAT ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `455.stp` | 1 ／ 10 | 圆柱 6、平面 4 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `456.stp` | 1 ／ 51 | 圆柱 25、平面 26 | 更新后 · EXTERNAL_CYLINDER ×13、FACE ×2、SHOULDER_FACE ×12、STEPPED_SHAFT ×1 | — |
| `457.stp` | 1 ／ 8 | 圆锥 4、圆柱 2、平面 2 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `458.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `459.stp` | 1 ／ 86 | 圆锥 2、圆柱 63、平面 21 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、CHAMFER ×2、EXTERNAL_CYLINDER ×10、FACE ×2、FLAT ×4、SHOULDER_FACE ×3 | — |
| `460.stp` | 1 ／ 76 | 样条 2、圆锥 6、圆柱 19、平面 43、圆环 6 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×2、EDGE_FILLET ×1、EXTERNAL_CYLINDER ×6、FACE ×2、RING_GROOVE ×1、SHOULDER_FACE ×3 | — |
| `461.stp` | 1 ／ 19 | 圆柱 8、平面 11 | 更新后 · AXIAL_BLIND_HOLE ×1、EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×5、STEPPED_SHAFT ×1 | — |
| `462.stp` | 1 ／ 86 | 圆锥 2、圆柱 63、平面 21 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、CHAMFER ×2、EXTERNAL_CYLINDER ×10、FACE ×2、FLAT ×4、SHOULDER_FACE ×3 | — |
| `463.stp` | 1 ／ 3 | 圆柱 1、球面 2 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `464.stp` | 1 ／ 28 | 圆柱 10、平面 12、圆环 6 | 更新后 · EDGE_FILLET ×4、EXTERNAL_CYLINDER ×2、FACE ×2、SHOULDER_FACE ×1 | — |
| `465.stp` | 1 ／ 209 | 样条 8、圆锥 29、圆柱 97、平面 57、圆环 18 | 精确识别超时，保留 B-Rep 结果 | — |
| `466.stp` | 1 ／ 15 | 圆柱 5、平面 10 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×4、FACE ×1、FLAT ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `467.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `468.stp` | 1 ／ 19 | 圆柱 5、平面 14 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、EXTERNAL_CYLINDER ×5、FACE ×2、FLAT ×4、SHOULDER_FACE ×4、STEPPED_SHAFT ×1 | — |
| `469.stp` | 1 ／ 25 | 圆锥 2、圆柱 10、拉伸 3、平面 10 | 更新后 · CHAMFER ×1、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×7、FACE ×2、SHOULDER_FACE ×5 | — |
| `470.stp` | 1 ／ 15 | 圆柱 5、平面 10 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×4、FACE ×1、FLAT ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `471.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `472.stp` | 1 ／ 101 | 圆锥 4、圆柱 46、平面 35、圆环 16 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×3、EDGE_FILLET ×3、EXTERNAL_CYLINDER ×12、FACE ×2、SHOULDER_FACE ×2 | — |
| `473.stp` | 1 ／ 129 | 样条 18、圆柱 61、平面 26、圆环 24 | 续跑 · 未判定主轴 | — |
| `474.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `475.stp` | 1 ／ 214 | 样条 8、圆锥 28、圆柱 95、平面 59、圆环 24 | 精确识别超时，保留 B-Rep 结果 | — |
| `476.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `477.stp` | 1 ／ 27 | 圆柱 13、平面 14 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `478.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `479.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `480.stp` | 1 ／ 249 | 样条 18、圆柱 113、平面 54、圆环 64 | 精确识别超时，保留 B-Rep 结果 | — |
| `481.stp` | 1 ／ 3 | 圆柱 1、球面 2 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `482.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `483.stp` | 1 ／ 99 | 圆柱 51、平面 48 | 续跑 · EXTERNAL_CYLINDER ×9、FACE ×2、SHOULDER_FACE ×4 | — |
| `484.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `485.stp` | 1 ／ 32 | 样条 3、圆锥 7、圆柱 13、平面 9 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×5、EXTERNAL_CYLINDER ×13、FACE ×2 | — |
| `486.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `487.stp` | 1 ／ 5 | 圆柱 1、平面 2、圆环 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `488.stp` | 1 ／ 223 | 样条 11、圆锥 12、圆柱 121、平面 57、圆环 22 | 精确识别超时，保留 B-Rep 结果 | — |
| `489.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `490.stp` | 1 ／ 7 | 圆柱 3、平面 4 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `491.stp` | 1 ／ 7 | 圆柱 3、平面 4 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `492.stp` | 1 ／ 7 | 圆柱 3、平面 4 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `493.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `494.stp` | 1 ／ 8 | 圆柱 2、平面 2、圆环 4 | 更新后 · EDGE_FILLET ×4、EXTERNAL_CYLINDER ×1 | — |
| `495.stp` | 5 ／ 40 | 圆锥 6、圆柱 10、平面 24 | 不符合单实体识别条件 | — |
| `496.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `497.stp` | 1 ／ 7 | 圆柱 3、平面 4 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `498.stp` | 2 ／ 26 | 圆柱 12、平面 14 | 不符合单实体识别条件 | — |
| `499.stp` | 1 ／ 42 | 圆锥 7、圆柱 16、平面 18、圆环 1 | 更新后 · AXIAL_CONICAL_BLIND_HOLE ×2、CHAMFER ×2、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×8、SHOULDER_FACE ×6 | — |
| `500.stp` | 1 ／ 15 | 圆锥 4、圆柱 7、平面 4 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_AXIAL_BORE ×1、STEPPED_SHAFT ×1 | — |
| `501.stp` | 1 ／ 15 | 圆锥 4、圆柱 7、平面 4 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_AXIAL_BORE ×1、STEPPED_SHAFT ×1 | — |
| `502.stp` | 1 ／ 82 | 样条 36、圆锥 21、圆柱 12、平面 10、圆环 3 | 续跑 · AXIAL_CONICAL_BLIND_HOLE ×2、CHAMFER ×1、EDGE_CHAMFER ×14、EDGE_FILLET ×1、EXTERNAL_CYLINDER ×6、FACE ×1、RADIAL_HOLE ×2、RING_GROOVE ×1、SHOULDER_FACE ×1 | — |
| `503.stp` | 1 ／ 12 | 样条 1、圆锥 2、圆柱 1、平面 8 | 续跑 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `504.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `505.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `506.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `507.stp` | 1 ／ 155 | 圆柱 67、平面 18、球面 36、圆环 34 | 续跑 · EDGE_FILLET ×32、EXTERNAL_CYLINDER ×2 | — |
| `508.stp` | 1 ／ 155 | 圆柱 67、平面 18、球面 36、圆环 34 | 续跑 · EDGE_FILLET ×32、EXTERNAL_CYLINDER ×2 | — |
| `509.stp` | 1 ／ 155 | 圆柱 67、平面 18、球面 36、圆环 34 | 续跑 · EDGE_FILLET ×32、EXTERNAL_CYLINDER ×2 | — |
| `510.stp` | 1 ／ 155 | 圆柱 67、平面 18、球面 36、圆环 34 | 续跑 · EDGE_FILLET ×32、EXTERNAL_CYLINDER ×2 | — |
| `511.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `512.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `513.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `514.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `515.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `516.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `517.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `518.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×2 | — |
| `519.stp` | 1 ／ 56 | 圆柱 27、平面 29 | 更新后 · ECCENTRIC_JOURNAL ×1、EXTERNAL_CYLINDER ×4、FACE ×1、SHOULDER_FACE ×3 | — |
| `520.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `521.stp` | 1 ／ 35 | 圆柱 17、平面 18 | 更新后 · EXTERNAL_CYLINDER ×9、FACE ×2、SHOULDER_FACE ×8、STEPPED_SHAFT ×1 | — |
| `522.stp` | 1 ／ 27 | 圆锥 2、圆柱 16、平面 9 | 更新后 · EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×3 | — |
| `523.stp` | 1 ／ 13 | 圆柱 3、平面 8、圆环 2 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×3、FACE ×2、FLAT ×2、SHOULDER_FACE ×2 | — |
| `524.stp` | 1 ／ 96 | 圆锥 4、圆柱 71、平面 21 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、CHAMFER ×2、EXTERNAL_CYLINDER ×10、FACE ×2、FLAT ×4、SHOULDER_FACE ×3 | — |
| `525.stp` | 1 ／ 22 | 圆柱 4、平面 11、圆环 7 | 更新后 · EDGE_FILLET ×3、EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×1 | — |
| `526.stp` | 1 ／ 9 | 圆锥 2、圆柱 3、平面 4 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `527.stp` | 2 ／ 40 | 圆柱 20、平面 20 | 不符合单实体识别条件 | — |
| `528.stp` | 1 ／ 39 | 样条 3、圆柱 21、平面 15 | 超时重试 · EXTERNAL_CYLINDER ×18、FACE ×1、RING_GROOVE ×1、ROUND_KEYWAY ×1、SHOULDER_FACE ×7 | — |
| `529.stp` | 1 ／ 7 | 圆柱 3、平面 4 | 更新后 · EXTERNAL_CYLINDER ×2、FACE ×2、RING_GROOVE ×1 | — |
| `530.stp` | 1 ／ 10 | 圆锥 1、圆柱 1、平面 8 | 更新后 · 未判定主轴 | — |
| `531.stp` | 1 ／ 9 | 圆锥 1、圆柱 1、平面 7 | 更新后 · 未判定主轴 | — |
| `532.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `533.stp` | 2 ／ 24 | 圆柱 12、平面 12 | 不符合单实体识别条件 | — |
| `534.stp` | 1 ／ 3 | 圆锥 1、平面 2 | 更新后 · 未判定主轴 | — |
| `535.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `536.stp` | 1 ／ 10 | 圆锥 2、圆柱 2、平面 6 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `537.stp` | 1 ／ 95 | 圆柱 47、平面 48 | 续跑 · EXTERNAL_CYLINDER ×11、FACE ×2、SHOULDER_FACE ×6 | — |
| `538.stp` | 2 ／ 44 | 圆柱 22、平面 22 | 不符合单实体识别条件 | — |
| `539.stp` | 1 ／ 9 | 样条 1、圆锥 2、圆柱 1、平面 5 | 续跑 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `540.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `541.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `542.stp` | 1 ／ 55 | 样条 24、圆柱 12、平面 13、圆环 6 | 精确识别超时，保留 B-Rep 结果 | — |
| `543.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `544.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `545.stp` | 1 ／ 8 | 圆锥 2、圆柱 2、平面 4 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×1、RADIAL_HOLE ×1 | — |
| `546.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `547.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `548.stp` | 1 ／ 7 | 圆锥 2、圆柱 3、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2、RADIAL_HOLE ×2 | — |
| `549.stp` | 1 ／ 71 | 圆柱 29、平面 42 | 续跑 · ECCENTRIC_JOURNAL ×4、EXTERNAL_CYLINDER ×9、FACE ×2、SHOULDER_FACE ×4 | — |
| `550.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `551.stp` | 1 ／ 163 | 圆锥 24、圆柱 81、平面 50、圆环 8 | 续跑 · EDGE_CHAMFER ×8、EDGE_FILLET ×8、EXTERNAL_CYLINDER ×21、FACE ×2、SHOULDER_FACE ×8 | — |
| `552.stp` | 1 ／ 4 | 圆锥 1、圆柱 1、平面 2 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `553.stp` | 1 ／ 17 | 圆柱 5、平面 12 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×3、FACE ×1、FLAT ×2、SHOULDER_FACE ×2 | — |
| `554.stp` | 1 ／ 10 | 圆锥 2、圆柱 2、平面 6 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `555.stp` | 3 ／ 51 | 圆柱 21、平面 30 | 不符合单实体识别条件 | — |
| `556.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `557.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `558.stp` | 1 ／ 3 | 圆锥 1、平面 2 | 更新后 · 未判定主轴 | — |
| `559.stp` | 1 ／ 10 | 圆锥 2、圆柱 2、平面 6 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `560.stp` | 1 ／ 8 | 平面 8 | 更新后 · 未判定主轴 | — |
| `561.stp` | 1 ／ 140 | 圆锥 45、圆柱 43、拉伸 36、平面 14、圆环 2 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×42、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×2 | — |
| `562.stp` | 1 ／ 139 | 样条 63、圆锥 9、圆柱 49、平面 15、圆环 3 | 精确识别超时，保留 B-Rep 结果 | — |
| `563.stp` | 1 ／ 3 | 圆锥 1、平面 2 | 更新后 · 未判定主轴 | — |
| `564.stp` | 1 ／ 140 | 圆锥 45、圆柱 43、拉伸 36、平面 14、圆环 2 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×42、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×2 | — |
| `565.stp` | 1 ／ 24 | 圆锥 2、圆柱 12、平面 10 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×3、FACE ×2、FLAT ×1、ROUND_KEYWAY ×1、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `566.stp` | 1 ／ 6 | 圆锥 2、圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `567.stp` | 1 ／ 141 | 样条 24、圆柱 61、平面 26、圆环 30 | 精确识别超时，保留 B-Rep 结果 | — |
| `568.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `569.stp` | 1 ／ 91 | 圆柱 35、平面 36、圆环 20 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `570.stp` | 1 ／ 181 | 样条 15、圆锥 48、圆柱 39、平面 41、圆环 38 | 精确识别超时，保留 B-Rep 结果 | — |
| `571.stp` | 1 ／ 22 | 圆柱 9、平面 13 | 更新后 · EXTERNAL_CYLINDER ×3、FLAT ×1、SHOULDER_FACE ×2 | — |
| `572.stp` | 1 ／ 15 | 圆锥 1、圆柱 3、平面 11 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `573.stp` | 1 ／ 179 | 样条 3、圆锥 1、圆柱 120、平面 55 | 精确识别超时，保留 B-Rep 结果 | — |
| `574.stp` | 1 ／ 91 | 圆锥 18、圆柱 33、平面 16、圆环 24 | 续跑 · CHAMFER ×2、CONICAL_BORE_WITH_PORT ×3、EDGE_CHAMFER ×2、EDGE_FILLET ×13、EXTERNAL_CYLINDER ×19、FACE ×1、SHOULDER_FACE ×3 | — |
| `575.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `576.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `577.stp` | 1 ／ 128 | 圆锥 42、圆柱 42、平面 42、圆环 2 | 续跑 · AXIAL_THROUGH_HOLE ×1、CHAMFER ×2、EDGE_CHAMFER ×38、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×6、FACE ×2 | — |
| `578.stp` | 2 ／ 13 | 圆锥 2、圆柱 6、平面 5 | 不符合单实体识别条件 | — |
| `579.stp` | 1 ／ 284 | 样条 54、圆锥 1、圆柱 70、平面 159 | 精确识别超时，保留 B-Rep 结果 | — |
| `580.stp` | 1 ／ 28 | 圆柱 1、平面 27 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `581.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `582.stp` | 1 ／ 87 | 圆柱 35、平面 36、圆环 16 | 续跑 · EDGE_FILLET ×14、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×3 | — |
| `583.stp` | 1 ／ 51 | 圆柱 25、平面 26 | 更新后 · EXTERNAL_CYLINDER ×13、FACE ×2、SHOULDER_FACE ×12、STEPPED_SHAFT ×1 | — |
| `584.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `585.stp` | 1 ／ 90 | 圆柱 35、平面 36、圆环 19 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `586.stp` | 1 ／ 179 | 样条 91、圆锥 36、圆柱 30、平面 18、圆环 4 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×4、EDGE_FILLET ×2、EXTERNAL_CONE ×1、EXTERNAL_CYLINDER ×11、FACE ×1、RING_GROOVE ×1、SHOULDER_FACE ×1 | — |
| `587.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `588.stp` | 1 ／ 15 | 圆柱 7、平面 8 | 更新后 · EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×4 | — |
| `589.stp` | 1 ／ 179 | 圆锥 46、圆柱 117、平面 14、圆环 2 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×42、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×2 | — |
| `590.stp` | 1 ／ 8 | 圆柱 1、平面 7 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FACE ×2、FLAT ×2 | — |
| `591.stp` | 1 ／ 8 | 圆柱 1、平面 7 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FACE ×2、FLAT ×2 | — |
| `592.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `593.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `594.stp` | 1 ／ 200 | 样条 8、圆锥 24、圆柱 100、平面 56、圆环 12 | 精确识别超时，保留 B-Rep 结果 | — |
| `595.stp` | 1 ／ 50 | 圆锥 1、圆柱 4、平面 45 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `596.stp` | 1 ／ 13 | 圆柱 4、平面 9 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `597.stp` | 22 ／ 1215 | 样条 239、圆锥 149、圆柱 377、平面 272、球面 41、圆环 137 | 不符合单实体识别条件 | — |
| `598.stp` | 1 ／ 682 | 圆锥 84、圆柱 100、拉伸 108、平面 78、回转 180、圆环 132 | 精确识别超时，保留 B-Rep 结果 | — |
| `599.stp` | 1 ／ 90 | 圆柱 35、平面 36、圆环 19 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `600.stp` | 1 ／ 432 | 圆锥 47、圆柱 330、平面 8、圆环 47 | 精确识别超时，保留 B-Rep 结果 | — |
| `601.stp` | 1 ／ 7 | 圆柱 1、平面 6 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×1 | B-Rep 核对为 Ø40 轴身上的凸肋，宽 10 mm、长 70 mm、顶面比外圆高 5 mm。复跑确认已排除扁位误报。 |
| `602.stp` | 1 ／ 29 | 圆柱 15、平面 14 | 更新后 · EXTERNAL_CYLINDER ×6、FACE ×1、RADIAL_HOLE ×1、RING_GROOVE ×1、SHOULDER_FACE ×4 | — |
| `603.stp` | 3 ／ 22 | 圆柱 6、平面 6、圆环 10 | 不符合单实体识别条件 | — |
| `604.stp` | 1 ／ 73 | 圆柱 12、平面 55、圆环 6 | 续跑 · EDGE_FILLET ×3、EXTERNAL_CYLINDER ×6、FACE ×1 | — |
| `605.stp` | 1 ／ 229 | 样条 57、圆锥 17、圆柱 103、平面 52 | 精确识别超时，保留 B-Rep 结果 | B-Rep 核对为轴向圆端槽，宽 32 mm、长 86 mm、圆端半径 16 mm。键连接用途待图纸核对。 |
| `606.stp` | 1 ／ 17 | 圆柱 8、平面 9 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×4、EXTERNAL_CYLINDER ×1、FLAT ×4、STEPPED_AXIAL_BORE ×1 | — |
| `607.stp` | 1 ／ 17 | 圆柱 8、平面 9 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×4、EXTERNAL_CYLINDER ×1、FLAT ×4、STEPPED_AXIAL_BORE ×1 | — |
| `608.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `609.stp` | 3 ／ 57 | 圆柱 27、平面 30 | 不符合单实体识别条件 | — |
| `610.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `611.stp` | 1 ／ 89 | 圆柱 35、平面 36、圆环 18 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `612.stp` | 1 ／ 87 | 样条 6、圆锥 5、圆柱 36、平面 32、圆环 8 | 精确识别超时，保留 B-Rep 结果 | — |
| `613.stp` | 1 ／ 51 | 圆柱 25、平面 26 | 更新后 · EXTERNAL_CYLINDER ×13、FACE ×2、SHOULDER_FACE ×12、STEPPED_SHAFT ×1 | — |
| `614.stp` | 1 ／ 141 | 样条 24、圆柱 61、平面 26、圆环 30 | 精确识别超时，保留 B-Rep 结果 | — |
| `615.stp` | 1 ／ 43 | 圆锥 8、圆柱 14、平面 15、圆环 6 | 定向复验 · AXIAL_CONICAL_BLIND_HOLE ×1、CHAMFER ×2、EDGE_CHAMFER ×3、EDGE_FILLET ×3、EXTERNAL_CYLINDER ×8、FACE ×2、RING_GROOVE ×1、ROUND_KEYWAY ×2、SHOULDER_FACE ×2 | 带同轴扩径锥面的盲孔 1 处。孔口 Ø20／90°／深 3 mm。 |
| `616.stp` | 1 ／ 35 | 圆锥 6、圆柱 14、平面 15 | 更新后 · AXIAL_CONICAL_BLIND_HOLE ×2、CHAMFER ×2、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×8、FACE ×2、ROUND_KEYWAY ×2、SHOULDER_FACE ×5 | — |
| `617.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `618.stp` | 1 ／ 7 | 圆柱 2、平面 5 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FLAT ×2 | — |
| `619.stp` | 1 ／ 3 | 圆柱 1、平面 1、球面 1 | 更新后 · BALL_END ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | T10 球头正例。外球冠半径 150 mm，颈部直径 Ø60。 |
| `620.stp` | 1 ／ 73 | 圆锥 1、圆柱 33、平面 39 | 续跑 · CHAMFER ×1、EXTERNAL_CYLINDER ×2、FACE ×1、SHOULDER_FACE ×1 | — |
| `621.stp` | 1 ／ 21 | 圆锥 4、圆柱 9、平面 8 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×3、FACE ×2 | — |
| `622.stp` | 1 ／ 23 | 圆锥 5、圆柱 10、平面 8 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×4、FACE ×2 | — |
| `623.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `624.stp` | 1 ／ 50 | 圆锥 1、圆柱 4、平面 45 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `625.stp` | 1 ／ 7 | 圆柱 3、平面 4 | 更新后 · EXTERNAL_CYLINDER ×2、FACE ×2、RING_GROOVE ×1 | — |
| `626.stp` | 3 ／ 16 | 圆柱 10、平面 6 | 不符合单实体识别条件 | — |
| `627.stp` | 1 ／ 15 | 圆锥 4、圆柱 7、平面 4 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `628.stp` | 1 ／ 9 | 圆锥 2、圆柱 3、平面 4 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `629.stp` | 1 ／ 11 | 圆锥 4、圆柱 3、平面 4 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×3、FACE ×2 | — |
| `630.stp` | 1 ／ 48 | 样条 3、圆柱 31、平面 14 | 超时重试 · EXTERNAL_CYLINDER ×24、FACE ×1、RING_GROOVE ×1、SHOULDER_FACE ×3 | — |
| `631.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `632.stp` | 1 ／ 97 | 圆柱 26、拉伸 2、平面 69 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×20、EXTERNAL_CYLINDER ×5、FACE ×2、FLAT ×40、RING_GROOVE ×1、SHOULDER_FACE ×3 | — |
| `633.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `634.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `635.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `636.stp` | 4 ／ 22 | 圆柱 14、平面 8 | 不符合单实体识别条件 | — |
| `637.stp` | 1 ／ 6 | 圆柱 1、平面 5 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `638.stp` | 1 ／ 245 | 圆柱 91、平面 36、球面 48、圆环 70 | 续跑 · EDGE_FILLET ×70、EXTERNAL_CYLINDER ×1 | — |
| `639.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `640.stp` | 1 ／ 17 | 圆锥 2、圆柱 4、平面 11 | 更新后 · CHAMFER ×1、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×2、FACE ×2、SHOULDER_FACE ×1、STEPPED_AXIAL_BORE ×1、STEPPED_SHAFT ×1 | — |
| `641.stp` | 1 ／ 90 | 圆柱 35、平面 36、圆环 19 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `642.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `643.stp` | 1 ／ 36 | 圆柱 20、平面 16 | 更新后 · 未判定主轴 | — |
| `644.stp` | 1 ／ 48 | 圆柱 15、平面 16、圆环 17 | 更新后 · EDGE_FILLET ×8、EXTERNAL_CYLINDER ×9、FACE ×1、RING_GROOVE ×1、SHOULDER_FACE ×3 | — |
| `645.stp` | 1 ／ 3 | 圆锥 1、平面 2 | 更新后 · 未判定主轴 | — |
| `646.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `647.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `648.stp` | 1 ／ 17 | 圆柱 5、平面 12 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×3、FACE ×1、FLAT ×2、SHOULDER_FACE ×2 | — |
| `649.stp` | 1 ／ 3 | 圆锥 1、平面 2 | 更新后 · 未判定主轴 | — |
| `650.stp` | 1 ／ 7 | 圆柱 3、平面 4 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `651.stp` | 1 ／ 43 | 圆柱 21、平面 22 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `652.stp` | 1 ／ 8 | 圆柱 3、平面 5 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `653.stp` | 1 ／ 16 | 圆柱 4、平面 12 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×3、FACE ×1、FLAT ×2、SHOULDER_FACE ×2 | — |
| `654.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `655.stp` | 1 ／ 90 | 圆柱 35、平面 36、圆环 19 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `656.stp` | 1 ／ 10 | 圆锥 2、圆柱 1、平面 7 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2、FLAT ×2 | — |
| `657.stp` | 1 ／ 96 | 圆锥 4、圆柱 71、平面 21 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、CHAMFER ×2、EXTERNAL_CYLINDER ×10、FACE ×2、FLAT ×4、SHOULDER_FACE ×3 | — |
| `658.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `659.stp` | 1 ／ 90 | 圆柱 35、平面 36、圆环 19 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `660.stp` | 1 ／ 89 | 圆柱 35、平面 36、圆环 18 | 续跑 · EDGE_FILLET ×16、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×2 | — |
| `661.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `662.stp` | 1 ／ 12 | 圆锥 1、圆柱 4、平面 7 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、CHAMFER ×1、EXTERNAL_CYLINDER ×3、FACE ×1、FLAT ×2、SHOULDER_FACE ×2 | — |
| `663.stp` | 1 ／ 95 | 圆柱 47、平面 48 | 续跑 · EXTERNAL_CYLINDER ×11、FACE ×2、SHOULDER_FACE ×6 | — |
| `664.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `665.stp` | 1 ／ 3 | 圆柱 1、球面 2 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `666.stp` | 1 ／ 29 | 样条 6、圆柱 12、平面 11 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×12、FACE ×1、FLAT ×2、SHOULDER_FACE ×3 | — |
| `667.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `668.stp` | 1 ／ 107 | 圆柱 29、平面 78 | 续跑 · AXIAL_BLIND_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×1、FLAT ×50 | — |
| `669.stp` | 1 ／ 15 | 圆柱 5、平面 10 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×4、FACE ×1、FLAT ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `670.stp` | 1 ／ 24 | 样条 3、圆锥 1、圆柱 16、平面 4 | 续跑 · CHAMFER ×1、EXTERNAL_CYLINDER ×16、FACE ×1、SHOULDER_FACE ×1 | — |
| `671.stp` | 1 ／ 79 | 样条 24、圆柱 50、平面 5 | 精确识别超时，保留 B-Rep 结果 | — |
| `672.stp` | 1 ／ 32 | 圆锥 1、圆柱 9、平面 15、圆环 7 | 更新后 · CHAMFER ×1、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×3、FACE ×2 | — |
| `673.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `674.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `675.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `676.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `677.stp` | 1 ／ 19 | 样条 2、圆柱 5、平面 12 | 续跑 · EXTERNAL_CYLINDER ×1 | — |
| `678.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `679.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `680.stp` | 1 ／ 35 | 圆柱 8、平面 27 | 更新后 · 未判定主轴 | — |
| `681.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `682.stp` | 1 ／ 12 | 圆锥 1、圆柱 4、平面 7 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、CHAMFER ×1、EXTERNAL_CYLINDER ×3、FACE ×1、FLAT ×2、SHOULDER_FACE ×2 | — |
| `683.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `684.stp` | 1 ／ 13 | 圆锥 2、圆柱 4、平面 5、圆环 2 | 更新后 · CHAMFER ×1、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×2、FACE ×1、INTERSECTING_OIL_HOLES ×1 | — |
| `685.stp` | 1 ／ 6 | 圆锥 1、圆柱 2、平面 3 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×2、FACE ×2、SHOULDER_FACE ×1、STEPPED_SHAFT ×1 | — |
| `686.stp` | 1 ／ 15 | 圆柱 5、平面 10 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×4、FACE ×1、FLAT ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `687.stp` | 1 ／ 29 | 样条 6、圆柱 12、平面 11 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×12、FACE ×1、FLAT ×2、SHOULDER_FACE ×3 | — |
| `688.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `689.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `690.stp` | 1 ／ 19 | 样条 2、圆柱 5、平面 12 | 续跑 · EXTERNAL_CYLINDER ×1 | — |
| `691.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `692.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `693.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `694.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `695.stp` | 1 ／ 7 | 圆柱 2、平面 5 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FLAT ×2 | — |
| `696.stp` | 1 ／ 149 | 样条 28、圆锥 1、圆柱 55、平面 39、圆环 26 | 续跑 · EDGE_CHAMFER ×1、EDGE_FILLET ×26、EXTERNAL_CYLINDER ×1 | — |
| `697.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `698.stp` | 1 ／ 35 | 圆柱 8、平面 27 | 更新后 · 未判定主轴 | — |
| `699.stp` | 1 ／ 24 | 样条 3、圆锥 1、圆柱 16、平面 4 | 续跑 · CHAMFER ×1、EXTERNAL_CYLINDER ×16、FACE ×1、SHOULDER_FACE ×1 | — |
| `700.stp` | 4 ／ 128 | 圆锥 28、圆柱 41、平面 42、圆环 17 | 不符合单实体识别条件 | — |
| `701.stp` | 1 ／ 79 | 样条 24、圆柱 50、平面 5 | 精确识别超时，保留 B-Rep 结果 | — |
| `702.stp` | 1 ／ 32 | 圆锥 1、圆柱 9、平面 15、圆环 7 | 更新后 · CHAMFER ×1、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×3、FACE ×2 | — |
| `703.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `704.stp` | 1 ／ 141 | 样条 24、圆柱 61、平面 26、圆环 30 | 精确识别超时，保留 B-Rep 结果 | — |
| `705.stp` | 1 ／ 51 | 圆柱 25、平面 26 | 更新后 · EXTERNAL_CYLINDER ×13、FACE ×2、SHOULDER_FACE ×12、STEPPED_SHAFT ×1 | — |
| `706.stp` | 1 ／ 17 | 圆锥 6、圆柱 7、平面 4 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×1、EXTERNAL_CONE ×1、EXTERNAL_CYLINDER ×6、FACE ×2、RADIAL_HOLE ×1、SHOULDER_FACE ×1 | — |
| `707.stp` | 5 ／ 103 | 样条 21、圆柱 34、平面 30、圆环 18 | 不符合单实体识别条件 | — |
| `708.stp` | 1 ／ 159 | 样条 28、圆锥 4、圆柱 54、平面 39、圆环 34 | 续跑 · EDGE_CHAMFER ×3、EDGE_FILLET ×31、EXTERNAL_CYLINDER ×1 | — |
| `709.stp` | 1 ／ 56 | 圆锥 1、圆柱 24、平面 10、圆环 21 | 更新后 · EDGE_FILLET ×15、EXTERNAL_CONE ×1、EXTERNAL_CYLINDER ×5、FACE ×1、SHOULDER_FACE ×1 | — |
| `710.stp` | 1 ／ 498 | 圆锥 4、圆柱 104、平面 388、圆环 2 | 精确识别超时，保留 B-Rep 结果 | — |
| `711.stp` | 1 ／ 12 | 样条 2、圆柱 7、平面 1、圆环 2 | 续跑 · EXTERNAL_CYLINDER ×1、FACE ×1、RADIAL_HOLE ×2 | — |
| `712.stp` | 1 ／ 123 | 样条 38、圆锥 5、圆柱 27、平面 24、圆环 29 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EDGE_FILLET ×23、EXTERNAL_CYLINDER ×7、FACE ×1、FLAT ×2、SHOULDER_FACE ×3 | — |
| `713.stp` | 1 ／ 17 | 圆锥 5、圆柱 4、平面 8 | 定向复验 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、AXIAL_CONICAL_BLIND_HOLE ×1、CHAMFER ×2、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×2、FACE ×2、FLAT ×2、SHOULDER_FACE ×1、STEPPED_SHAFT ×1 | 带同轴扩径锥面的盲孔 1 处。孔口 Ø5／60°／深 2.555 mm。 |
| `714.stp` | 1 ／ 14 | 圆锥 3、圆柱 1、平面 10 | 更新后 · CHAMFER ×1、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `715.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `716.stp` | 1 ／ 23 | 圆锥 2、圆柱 14、平面 7 | 更新后 · AXIAL_BLIND_HOLE ×1、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×5、FACE ×2、SHOULDER_FACE ×2 | — |
| `717.stp` | 1 ／ 15 | 圆锥 2、圆柱 5、平面 7、圆环 1 | 更新后 · CHAMFER ×1、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×3、FACE ×2 | — |
| `718.stp` | 1 ／ 51 | 圆柱 25、平面 26 | 更新后 · EXTERNAL_CYLINDER ×13、FACE ×2、SHOULDER_FACE ×12、STEPPED_SHAFT ×1 | — |
| `719.stp` | 1 ／ 64 | 圆柱 32、平面 32 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、ECCENTRIC_JOURNAL ×2、EXTERNAL_CYLINDER ×8、FACE ×2、FLAT ×2、SHOULDER_FACE ×5 | — |
| `720.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `721.stp` | 1 ／ 7 | 圆柱 3、平面 4 | 更新后 · EXTERNAL_CYLINDER ×2、FACE ×2、RING_GROOVE ×1 | — |
| `722.stp` | 1 ／ 10 | 圆柱 6、平面 4 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `723.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `724.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `725.stp` | 1 ／ 21 | 样条 2、圆锥 2、圆柱 7、平面 10 | 续跑 · AXIAL_CONICAL_BLIND_HOLE ×1、EXTERNAL_CYLINDER ×4、FACE ×1、SHOULDER_FACE ×2 | — |
| `726.stp` | 1 ／ 6 | 圆柱 1、平面 5 | 更新后 · 未判定主轴 | — |
| `727.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `728.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `729.stp` | 1 ／ 5 | 圆柱 2、平面 3 | 更新后 · EXTERNAL_CYLINDER ×2、FACE ×2、SHOULDER_FACE ×1、STEPPED_SHAFT ×1 | — |
| `730.stp` | 1 ／ 5 | 圆柱 2、平面 3 | 更新后 · AXIAL_BLIND_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `731.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `732.stp` | 1 ／ 22 | 样条 2、圆锥 2、圆柱 8、平面 10 | 续跑 · AXIAL_CONICAL_BLIND_HOLE ×1、EXTERNAL_CYLINDER ×4、FACE ×1、SHOULDER_FACE ×2 | — |
| `733.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `734.stp` | 1 ／ 11 | 圆锥 3、圆柱 4、平面 4 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×4、FACE ×2、SHOULDER_FACE ×2 | — |
| `735.stp` | 1 ／ 422 | 样条 3、圆锥 4、圆柱 148、平面 267 | 精确识别超时，保留 B-Rep 结果 | — |
| `736.stp` | 1 ／ 108 | 圆锥 8、圆柱 42、平面 55、圆环 3 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、CHAMFER ×2、EDGE_CHAMFER ×3、EDGE_FILLET ×3、EXTERNAL_CONE ×1、EXTERNAL_CYLINDER ×8、FACE ×1、FLAT ×4、SHOULDER_FACE ×1、STEPPED_AXIAL_BORE ×1 | — |
| `737.stp` | 1 ／ 81 | 圆锥 7、圆柱 28、平面 46 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×5、EXTERNAL_CYLINDER ×10、FACE ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `738.stp` | 1 ／ 4 | 圆柱 4 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `739.stp` | 1 ／ 31 | 样条 8、圆柱 12、平面 11 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×12、FACE ×1、FLAT ×2、SHOULDER_FACE ×3 | — |
| `740.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `741.stp` | 1 ／ 8 | 平面 8 | 更新后 · 未判定主轴 | — |
| `742.stp` | 1 ／ 28 | 样条 6、圆柱 11、平面 11 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×11、FACE ×1、FLAT ×2、SHOULDER_FACE ×3 | — |
| `743.stp` | 1 ／ 121 | 圆柱 45、平面 36、球面 12、圆环 28 | 续跑 · EDGE_FILLET ×21、EXTERNAL_CYLINDER ×10、FACE ×2、FLAT ×8、SHOULDER_FACE ×1 | — |
| `744.stp` | 1 ／ 140 | 圆锥 45、圆柱 43、拉伸 36、平面 14、圆环 2 | 续跑 · CHAMFER ×1、EDGE_CHAMFER ×42、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×2 | — |
| `745.stp` | 1 ／ 108 | 样条 14、圆锥 5、圆柱 30、平面 28、圆环 31 | 续跑 · AXIAL_BLIND_HOLE ×1、EDGE_FILLET ×24、EXTERNAL_CYLINDER ×7、INTERSECTING_OIL_HOLES ×2、SHOULDER_FACE ×2 | — |
| `746.stp` | 1 ／ 27 | 圆锥 5、圆柱 10、平面 12 | 更新后 · AXIAL_CONICAL_BLIND_HOLE ×2、CHAMFER ×2、EXTERNAL_CYLINDER ×5、SHOULDER_FACE ×4 | — |
| `747.stp` | 1 ／ 31 | 圆锥 4、圆柱 14、平面 11、圆环 2 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×1、EDGE_FILLET ×1、EXTERNAL_CYLINDER ×6、FACE ×1、RING_GROOVE ×1、SHOULDER_FACE ×3 | — |
| `748.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `749.stp` | 1 ／ 5 | 圆柱 1、平面 2、圆环 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `750.stp` | 1 ／ 5 | 圆柱 1、平面 2、圆环 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `751.stp` | 1 ／ 134 | 样条 54、圆锥 39、圆柱 28、平面 13 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×7、FACE ×2、RING_GROOVE ×2、ROUND_KEYWAY ×1、SHOULDER_FACE ×3 | — |
| `752.stp` | 1 ／ 20 | 样条 6、圆锥 3、圆柱 3、平面 3、圆环 5 | 续跑 · EDGE_FILLET ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `753.stp` | 1 ／ 19 | 圆柱 9、平面 6、球面 4 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `754.stp` | 1 ／ 10 | 拉伸 3、平面 7 | 更新后 · 未判定主轴 | — |
| `755.stp` | 2 ／ 62 | 圆锥 17、圆柱 20、平面 22、球面 2、圆环 1 | 不符合单实体识别条件 | — |
| `756.stp` | 1 ／ 36 | 圆柱 11、平面 11、圆环 14 | 更新后 · EDGE_FILLET ×5、EXTERNAL_CYLINDER ×7、FACE ×1、ROUND_KEYWAY ×1、SHOULDER_FACE ×3 | — |
| `757.stp` | 1 ／ 8 | 圆柱 2、平面 2、圆环 4 | 更新后 · EDGE_FILLET ×4、EXTERNAL_CYLINDER ×1 | — |
| `758.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `759.stp` | 1 ／ 141 | 样条 24、圆柱 61、平面 26、圆环 30 | 精确识别超时，保留 B-Rep 结果 | — |
| `760.stp` | 1 ／ 45 | 圆锥 3、圆柱 16、平面 26 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、ECCENTRIC_JOURNAL ×1、EXTERNAL_CYLINDER ×11、FACE ×2、FLAT ×2、RING_GROOVE ×1、SHOULDER_FACE ×6 | — |
| `761.stp` | 1 ／ 119 | 圆柱 51、平面 14、球面 28、圆环 26 | 续跑 · EDGE_FILLET ×24、EXTERNAL_CYLINDER ×1 | — |
| `762.stp` | 1 ／ 10 | 圆锥 3、圆柱 4、平面 3 | 更新后 · CHAMFER ×1、EXTERNAL_CONE ×2、EXTERNAL_CYLINDER ×4、FACE ×2、SHOULDER_FACE ×1 | T04 外圆锥面正例。两段外锥面长度为 16 mm 和 15 mm。 |
| `763.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `764.stp` | 1 ／ 4 | 圆柱 2、平面 2 | 更新后 · AXIAL_THROUGH_HOLE ×1、EXTERNAL_CYLINDER ×1、FACE ×2、HOLLOW_SHAFT ×1 | — |
| `765.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `766.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `767.stp` | 1 ／ 16 | 圆柱 7、平面 9 | 更新后 · EXTERNAL_CYLINDER ×4、FACE ×1、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `768.stp` | 1 ／ 15 | 圆柱 5、平面 10 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×4、FACE ×1、FLAT ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `769.stp` | 1 ／ 95 | 圆柱 47、平面 48 | 续跑 · EXTERNAL_CYLINDER ×11、FACE ×2、SHOULDER_FACE ×6 | — |
| `770.stp` | 1 ／ 9 | 圆柱 4、平面 5 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `771.stp` | 1 ／ 8 | 圆柱 3、平面 5 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `772.stp` | 1 ／ 16 | 圆锥 1、圆柱 4、平面 4、圆环 7 | 更新后 · AXIAL_BLIND_HOLE ×1、EDGE_FILLET ×2、EXTERNAL_CYLINDER ×3、SHOULDER_FACE ×2 | — |
| `773.stp` | 1 ／ 142 | 样条 24、圆锥 24、圆柱 41、平面 29、圆环 24 | 系统拒绝（UNSUPPORTED_MODEL） | — |
| `774.stp` | 1 ／ 13 | 圆柱 6、平面 7 | 更新后 · EXTERNAL_CYLINDER ×5、FACE ×2、RING_GROOVE ×1、SHOULDER_FACE ×3 | — |
| `775.stp` | 1 ／ 6 | 圆柱 2、平面 4 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×1、FLAT ×1、RADIAL_HOLE ×1 | — |
| `776.stp` | 1 ／ 19 | 圆柱 9、平面 10 | 更新后 · AXIAL_BLIND_HOLE ×1、EXTERNAL_CYLINDER ×4、FACE ×2、SHOULDER_FACE ×3、STEPPED_SHAFT ×1 | — |
| `777.stp` | 1 ／ 84 | 圆锥 2、圆柱 18、平面 64 | 续跑 · EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×3、FACE ×1、SHOULDER_FACE ×1 | — |
| `778.stp` | 1 ／ 14 | 平面 14 | 更新后 · 未判定主轴 | — |
| `779.stp` | 1 ／ 9 | 圆锥 3、圆柱 1、拉伸 1、平面 4 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `780.stp` | 1 ／ 26 | 圆锥 1、圆柱 12、平面 13 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×6、FACE ×2、SHOULDER_FACE ×5、STEPPED_SHAFT ×1 | — |
| `781.stp` | 1 ／ 17 | 圆柱 6、平面 7、圆环 4 | 更新后 · EDGE_FILLET ×2、EXTERNAL_CYLINDER ×3、FACE ×2 | — |
| `782.stp` | 1 ／ 21 | 圆柱 10、平面 11 | 更新后 · EXTERNAL_CYLINDER ×4、FACE ×2、SHOULDER_FACE ×3、STEPPED_SHAFT ×1 | — |
| `783.stp` | 1 ／ 18 | 圆锥 1、圆柱 8、平面 9 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×5、FACE ×2、SHOULDER_FACE ×4、STEPPED_SHAFT ×1 | — |
| `784.stp` | 2 ／ 8 | 圆柱 4、平面 4 | 不符合单实体识别条件 | — |
| `785.stp` | 2 ／ 64 | 圆柱 29、平面 35 | 不符合单实体识别条件 | — |
| `786.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `787.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `788.stp` | 1 ／ 106 | 圆柱 51、平面 36、圆环 19 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `789.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `790.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `791.stp` | 1 ／ 111 | 圆锥 4、圆柱 45、平面 59、圆环 3 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×24、CHAMFER ×2、EDGE_CHAMFER ×1、EDGE_FILLET ×3、EXTERNAL_CYLINDER ×5、FACE ×1、FLAT ×32、ROUND_KEYWAY ×1 | — |
| `792.stp` | 1 ／ 6 | 圆柱 2、平面 4 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×1、FLAT ×1、RADIAL_HOLE ×1 | — |
| `793.stp` | 1 ／ 153 | 圆锥 36、圆柱 44、平面 50、球面 1、圆环 22 | 续跑 · EDGE_FILLET ×3、EXTERNAL_CYLINDER ×4、RADIAL_HOLE ×6、SHOULDER_FACE ×1 | — |
| `794.stp` | 1 ／ 7 | 圆柱 1、平面 6 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FACE ×1、FLAT ×2 | — |
| `795.stp` | 1 ／ 98 | 圆锥 12、圆柱 15、平面 61、圆环 10 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×1、EDGE_FILLET ×4、EXTERNAL_CYLINDER ×6、FACE ×1、RADIAL_HOLE ×1 | — |
| `796.stp` | 1 ／ 9 | 圆柱 4、平面 5 | 更新后 · AXIAL_BLIND_HOLE ×1、EXTERNAL_CYLINDER ×2、FACE ×2、RING_GROOVE ×1 | — |
| `797.stp` | 1 ／ 11 | 圆锥 3、圆柱 2、平面 6 | 更新后 · CHAMFER ×1、EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `798.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `799.stp` | 1 ／ 83 | 圆柱 1、平面 82 | 续跑 · EXTERNAL_CYLINDER ×1 | — |
| `800.stp` | 1 ／ 90 | 圆柱 4、平面 86 | 续跑 · EXTERNAL_CYLINDER ×1 | — |
| `801.stp` | 1 ／ 29 | 圆柱 8、平面 21 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2 | — |
| `802.stp` | 1 ／ 43 | 样条 1、圆锥 3、圆柱 23、平面 11、圆环 5 | 续跑 · EDGE_FILLET ×4、EXTERNAL_CYLINDER ×4、FACE ×1 | — |
| `803.stp` | 1 ／ 18 | 圆锥 1、圆柱 5、平面 12 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、CHAMFER ×1、EXTERNAL_CYLINDER ×4、FACE ×1、FLAT ×2、SHOULDER_FACE ×3 | — |
| `804.stp` | 1 ／ 29 | 样条 6、圆锥 1、圆柱 11、平面 11 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、CHAMFER ×1、EXTERNAL_CYLINDER ×11、FACE ×1、FLAT ×2、SHOULDER_FACE ×3 | — |
| `805.stp` | 1 ／ 93 | 圆柱 1、拉伸 36、平面 56 | 续跑 · EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `806.stp` | 1 ／ 26 | 圆柱 12、平面 14 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `807.stp` | 1 ／ 42 | 圆锥 7、圆柱 14、平面 12、圆环 9 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×4、EDGE_FILLET ×6、EXTERNAL_CYLINDER ×8、FACE ×2、SHOULDER_FACE ×3 | — |
| `808.stp` | 1 ／ 93 | 圆柱 1、拉伸 36、平面 56 | 续跑 · EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `809.stp` | 1 ／ 155 | 样条 28、圆锥 5、圆柱 57、平面 39、圆环 26 | 续跑 · EDGE_CHAMFER ×4、EDGE_FILLET ×26、EXTERNAL_CYLINDER ×1 | — |
| `810.stp` | 1 ／ 44 | 圆锥 9、圆柱 11、平面 24 | 定向复验 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×5、AXIAL_CONICAL_BLIND_HOLE ×2、CHAMFER ×2、EDGE_CHAMFER ×2、EXTERNAL_CYLINDER ×7、FACE ×2、FLAT ×6、RING_GROOVE ×1、SHOULDER_FACE ×3 | 带同轴扩径锥面的盲孔 2 处。孔口 Ø13.44／90°／深 3.42 mm、孔口 Ø17.92／90°／深 4.46 mm。 |
| `811.stp` | 1 ／ 34 | 圆锥 1、圆柱 11、平面 19、圆环 3 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、AXIAL_BLIND_HOLE ×1、ECCENTRIC_JOURNAL ×1、EDGE_CHAMFER ×1、EDGE_FILLET ×3、EXTERNAL_CYLINDER ×4、FACE ×1、FLAT ×4 | — |
| `812.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `813.stp` | 1 ／ 22 | 圆锥 1、圆柱 10、平面 11 | 更新后 · AXIAL_BLIND_HOLE ×1、AXIAL_CONICAL_BLIND_HOLE ×1、EXTERNAL_CYLINDER ×3、FACE ×1、SHOULDER_FACE ×2 | — |
| `814.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `815.stp` | 1 ／ 103 | 样条 17、圆锥 5、圆柱 27、平面 25、圆环 29 | 续跑 · AXIAL_BLIND_HOLE ×1、EDGE_FILLET ×22、EXTERNAL_CYLINDER ×7、INTERSECTING_OIL_HOLES ×2、SHOULDER_FACE ×3 | — |
| `816.stp` | 1 ／ 61 | 圆柱 29、平面 32 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、ECCENTRIC_JOURNAL ×3、EXTERNAL_CYLINDER ×9、FACE ×2、FLAT ×2、SHOULDER_FACE ×6 | — |
| `817.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `818.stp` | 1 ／ 257 | 样条 177、圆柱 10、拉伸 2、平面 68 | 精确识别超时，保留 B-Rep 结果 | — |
| `819.stp` | 1 ／ 43 | 样条 6、圆柱 29、平面 8 | 精确识别超时，保留 B-Rep 结果 | — |
| `820.stp` | 1 ／ 59 | 样条 8、圆锥 2、圆柱 39、平面 10 | 精确识别超时，保留 B-Rep 结果 | — |
| `821.stp` | 1 ／ 161 | 样条 101、圆柱 49、平面 11 | 精确识别超时，保留 B-Rep 结果 | — |
| `822.stp` | 1 ／ 82 | 样条 35、圆柱 33、平面 14 | 精确识别超时，保留 B-Rep 结果 | — |
| `823.stp` | 1 ／ 51 | 圆柱 25、平面 26 | 更新后 · EXTERNAL_CYLINDER ×13、FACE ×2、SHOULDER_FACE ×12、STEPPED_SHAFT ×1 | — |
| `824.stp` | 1 ／ 9 | 圆锥 2、圆柱 3、平面 4 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `825.stp` | 2 ／ 15 | 圆柱 4、拉伸 2、平面 9 | 不符合单实体识别条件 | — |
| `826.stp` | 1 ／ 162 | 样条 28、圆锥 3、圆柱 61、平面 40、圆环 30 | 续跑 · EDGE_CHAMFER ×2、EDGE_FILLET ×27、EXTERNAL_CYLINDER ×1 | — |
| `827.stp` | 1 ／ 25 | 圆锥 2、圆柱 10、平面 13 | 更新后 · AXIAL_CONICAL_BLIND_HOLE ×2、EXTERNAL_CYLINDER ×3、FACE ×1、ROUND_KEYWAY ×2、SHOULDER_FACE ×2 | — |
| `828.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `829.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `830.stp` | 1 ／ 564 | 样条 112、圆柱 157、平面 46、球面 32、圆环 217 | 精确识别超时，保留 B-Rep 结果 | — |
| `831.stp` | 9 ／ 59 | 圆柱 19、平面 40 | 不符合单实体识别条件 | — |
| `832.stp` | 9 ／ 59 | 圆柱 19、平面 40 | 不符合单实体识别条件 | — |
| `833.stp` | 1 ／ 42 | 圆柱 20、平面 22 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `834.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `835.stp` | 3 ／ 57 | 圆柱 27、平面 30 | 不符合单实体识别条件 | — |
| `836.stp` | 1 ／ 110 | 样条 64、圆锥 4、圆柱 26、平面 16 | 精确识别超时，保留 B-Rep 结果 | — |
| `837.stp` | 1 ／ 90 | 圆柱 35、平面 36、圆环 19 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `838.stp` | 1 ／ 90 | 圆柱 35、平面 36、圆环 19 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `839.stp` | 1 ／ 7 | 圆柱 1、平面 6 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FACE ×1、FLAT ×2 | — |
| `840.stp` | 2 ／ 6 | 圆柱 2、平面 4 | 不符合单实体识别条件 | — |
| `841.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `842.stp` | 1 ／ 292 | 圆锥 29、圆柱 91、平面 8、圆环 164 | 精确识别超时，保留 B-Rep 结果 | — |
| `843.stp` | 1 ／ 96 | 圆锥 4、圆柱 71、平面 21 | 续跑 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、CHAMFER ×2、EXTERNAL_CYLINDER ×10、FACE ×2、FLAT ×4、SHOULDER_FACE ×3 | — |
| `844.stp` | 1 ／ 3 | 圆锥 1、平面 2 | 更新后 · 未判定主轴 | — |
| `845.stp` | 1 ／ 95 | 圆柱 47、平面 48 | 续跑 · EXTERNAL_CYLINDER ×5、FACE ×2、SHOULDER_FACE ×2 | — |
| `846.stp` | 1 ／ 90 | 样条 3、圆柱 40、平面 26、圆环 21 | 续跑 · 未判定主轴 | — |
| `847.stp` | 1 ／ 7 | 圆柱 1、平面 6 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FACE ×1、FLAT ×2 | — |
| `848.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `849.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `850.stp` | 1 ／ 61 | 圆柱 26、平面 35 | 更新后 · ECCENTRIC_JOURNAL ×4、EXTERNAL_CYLINDER ×14、FACE ×2、FLAT ×16、SHOULDER_FACE ×9 | — |
| `851.stp` | 1 ／ 75 | 样条 5、圆锥 1、圆柱 48、平面 17、圆环 4 | 精确识别超时，保留 B-Rep 结果 | — |
| `852.stp` | 1 ／ 30 | 样条 1、圆锥 10、圆柱 9、平面 7、圆环 3 | 续跑 · AXIAL_CONICAL_BLIND_HOLE ×2、CHAMFER ×2、EDGE_CHAMFER ×3、EDGE_FILLET ×3、EXTERNAL_CYLINDER ×5、FACE ×2、RADIAL_HOLE ×1、RING_GROOVE ×1 | — |
| `853.stp` | 1 ／ 90 | 圆柱 35、平面 36、圆环 19 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `854.stp` | 1 ／ 22 | 圆柱 13、平面 9 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×4、EXTERNAL_CYLINDER ×1、FLAT ×4、STEPPED_AXIAL_BORE ×1 | — |
| `855.stp` | 1 ／ 5 | 圆锥 2、圆柱 1、平面 2 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `856.stp` | 1 ／ 51 | 圆柱 25、平面 26 | 更新后 · EXTERNAL_CYLINDER ×13、FACE ×2、SHOULDER_FACE ×12、STEPPED_SHAFT ×1 | — |
| `857.stp` | 1 ／ 16 | 圆柱 4、平面 12 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×3、FACE ×1、FLAT ×2、SHOULDER_FACE ×2 | — |
| `858.stp` | 1 ／ 32 | 圆柱 8、平面 24 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×2、EXTERNAL_CYLINDER ×5、FACE ×2、FLAT ×4、SHOULDER_FACE ×4、STEPPED_SHAFT ×1 | — |
| `859.stp` | 1 ／ 15 | 圆柱 5、平面 10 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×4、FACE ×1、FLAT ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `860.stp` | 1 ／ 108 | 圆柱 41、平面 36、圆环 31 | 续跑 · EDGE_FILLET ×22、EXTERNAL_CYLINDER ×10、FACE ×2、FLAT ×8、SHOULDER_FACE ×1 | — |
| `861.stp` | 1 ／ 7 | 圆柱 2、平面 5 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FLAT ×2 | — |
| `862.stp` | 1 ／ 203 | 样条 32、圆柱 81、平面 34、圆环 56 | 精确识别超时，保留 B-Rep 结果 | — |
| `863.stp` | 1 ／ 7 | 圆柱 4、平面 3 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `864.stp` | 24 ／ 250 | 样条 72、圆柱 89、平面 89 | 不符合单实体识别条件 | — |
| `865.stp` | 1 ／ 9 | 圆锥 2、圆柱 3、平面 4 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×3、FACE ×2、SHOULDER_FACE ×2、STEPPED_SHAFT ×1 | — |
| `866.stp` | 1 ／ 88 | 圆柱 33、平面 36、圆环 19 | 续跑 · EDGE_FILLET ×17、EXTERNAL_CYLINDER ×15、FACE ×2、FLAT ×16、SHOULDER_FACE ×1 | — |
| `867.stp` | 1 ／ 156 | 样条 28、圆锥 5、圆柱 57、平面 39、圆环 27 | 续跑 · EDGE_CHAMFER ×4、EDGE_FILLET ×27、EXTERNAL_CYLINDER ×1 | — |
| `868.stp` | 1 ／ 33 | 样条 3、圆锥 3、圆柱 18、平面 9 | 超时重试 · CHAMFER ×2、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×2、FACE ×2、ROUND_KEYWAY ×1、STEPPED_AXIAL_BORE ×1 | — |
| `869.stp` | 1 ／ 45 | 样条 6、圆柱 24、平面 15 | 精确识别超时，保留 B-Rep 结果 | — |
| `870.stp` | 1 ／ 8 | 圆柱 2、平面 3、圆环 3 | 更新后 · EXTERNAL_CYLINDER ×2、FACE ×2、SHOULDER_FACE ×1 | — |
| `871.stp` | 1 ／ 64 | 圆锥 8、圆柱 22、平面 14、圆环 20 | 更新后 · EDGE_CHAMFER ×6、EXTERNAL_CYLINDER ×5、FACE ×1 | — |
| `872.stp` | 1 ／ 34 | 圆柱 16、平面 18 | 更新后 · EXTERNAL_CYLINDER ×2 | — |
| `873.stp` | 1 ／ 37 | 圆锥 4、圆柱 15、平面 13、圆环 5 | 更新后 · CHAMFER ×2、EDGE_CHAMFER ×1、EDGE_FILLET ×4、EXTERNAL_CYLINDER ×6、FACE ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `874.stp` | 1 ／ 9 | 圆锥 2、圆柱 3、平面 4 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×1 | — |
| `875.stp` | 1 ／ 80 | 样条 27、圆锥 2、圆柱 42、平面 9 | 精确识别超时，保留 B-Rep 结果 | — |
| `876.stp` | 5 ／ 172 | 样条 44、圆锥 26、圆柱 46、平面 48、圆环 8 | 不符合单实体识别条件 | — |
| `877.stp` | 1 ／ 5 | 圆柱 1、平面 2、圆环 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `878.stp` | 2 ／ 66 | 圆柱 23、平面 29、圆环 14 | 不符合单实体识别条件 | — |
| `879.stp` | 1 ／ 21 | 圆柱 6、平面 15 | 更新后 · EXTERNAL_CYLINDER ×3、FACE ×2、RING_GROOVE ×1、SHOULDER_FACE ×1 | — |
| `880.stp` | 1 ／ 7 | 圆柱 1、平面 6 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EXTERNAL_CYLINDER ×1、FACE ×1、FLAT ×2 | — |
| `881.stp` | 1 ／ 6 | 平面 6 | 更新后 · 未判定主轴 | — |
| `882.stp` | 1 ／ 71 | 圆锥 8、圆柱 24、平面 25、圆环 14 | 续跑 · CHAMFER ×2、EDGE_CHAMFER ×6、EDGE_FILLET ×6、EXTERNAL_CYLINDER ×14、FACE ×2、RING_GROOVE ×4、SHOULDER_FACE ×3 | — |
| `883.stp` | 1 ／ 3 | 圆柱 1、平面 2 | 更新后 · EXTERNAL_CYLINDER ×1、FACE ×2 | — |
| `884.stp` | 1 ／ 30 | 圆锥 2、圆柱 11、平面 16、圆环 1 | 更新后 · CHAMFER ×1、EDGE_CHAMFER ×1、EXTERNAL_CYLINDER ×7、FACE ×1、SHOULDER_FACE ×4 | — |
| `885.stp` | 1 ／ 21 | 圆柱 4、平面 13、圆环 4 | 更新后 · PISTON_ROD_OPPOSED_WRENCH_FLATS ×1、EDGE_FILLET ×1、EXTERNAL_CYLINDER ×4、FACE ×1、FLAT ×2、SHOULDER_FACE ×2 | — |
| `886.stp` | 1 ／ 26 | 圆柱 12、平面 6、球面 8 | 更新后 · EXTERNAL_CYLINDER ×1 | — |
| `887.stp` | 1 ／ 24 | 圆柱 10、平面 14 | 更新后 · EXTERNAL_CYLINDER ×7、FACE ×1、ROUND_KEYWAY ×1、SHOULDER_FACE ×6 | — |
| `888.stp` | 1 ／ 35 | 圆锥 2、圆柱 16、平面 17 | 更新后 · CHAMFER ×2、EXTERNAL_CYLINDER ×4、FACE ×2、RING_GROOVE ×1、SHOULDER_FACE ×2 | — |
| `889.stp` | 1 ／ 118 | 圆柱 45、平面 36、球面 12、圆环 25 | 续跑 · EDGE_FILLET ×19、EXTERNAL_CYLINDER ×10、FACE ×2、FLAT ×8、SHOULDER_FACE ×2 | — |
| `890.stp` | 1 ／ 7 | 圆柱 2、平面 2、圆环 3 | 更新后 · EDGE_FILLET ×2、EXTERNAL_CYLINDER ×2、FACE ×2 | — |
| `891.stp` | 1 ／ 221 | 样条 10、圆柱 91、平面 38、圆环 82 | 精确识别超时，保留 B-Rep 结果 | — |
| `892.stp` | 1 ／ 31 | 圆锥 4、圆柱 8、平面 11、圆环 8 | 更新后 · CHAMFER ×1、EDGE_FILLET ×1、EXTERNAL_CYLINDER ×3、FACE ×2、RING_GROOVE ×1 | — |
