# 加工特征算法迁移清册

基线提交 `4155ea9`。93 个去重编码包含 62 个几何/组合/派生条目、19 个 PMI 螺纹条目和 12 个图纸参考条目。本地 JSON 覆盖其中 16 个，其他自动定义使用静态默认配置。规则函数按 `analyze.py` 的调度核对，函数短名可在该文件的 import 中定位。首批槽同时列出圆端键槽和轴向键槽候选，两项保持各自的语义。

P1 的可信 Python 兼容适配保留各编码原有识别顺序和结果。独立容器试运行支持 JS 声明这些旧算法作为依赖。下表仍记录各编码的实际迁移状态，试运行编码不进入正式定义清册。

P3 的动态治理可以对新编码保存草稿、回归、独立审核并发布不可变版本。既有兼容编码仍以本表的迁移验收状态为准，P3 未切换这些编码的识别实现。

| 编码 | 名称 | 结果类型 | 当前实现 | JSON 覆盖 | 证据模式 | 迁移状态 |
| --- | --- | --- | --- | --- | --- | --- |
| SHAFT_RING_GROOVE | 外圆环槽 | ring_groove | ring_groove.ring_grooves | 启用 | 几何 | P5 JS 实现，已通过切换验收（ACC-P01-RING-001） |
| SHAFT_RADIAL_HOLE | 径向通孔 | radial_through_hole | radial_hole.radial_holes | 启用 | 几何 | P5 JS 实现，已通过切换验收（ACC-P02-RADIAL-001） |
| SHAFT_RADIAL_BLIND_HOLE | 径向盲孔 | radial_blind_hole | radial_hole.radial_blind_holes | 启用 | 几何 | Python 兼容 |
| SHAFT_EXTERNAL_CYLINDER | 外圆 | shaft_external_surface | shaft_turning.shaft_external_surfaces | 启用 | 几何 | P5 JS 实现，已通过切换验收（ACC-P01-CYLINDER-001） |
| SHAFT_BOSS_INTERRUPTED_CYLINDER | 带凸台外圆 | boss_interrupted_cylinder | shaft_turning.shaft_external_surfaces | — | 几何 | Python 兼容 |
| SHAFT_FACE | 端面 | shaft_end_face | rounded_terminal_faces | 启用 | 几何 | P5 JS 实现，已通过切换验收（ACC-P05-FACE-001） |
| SHAFT_SHOULDER_FACE | 台阶肩面 | shaft_shoulder_face | shoulders_with_rounds | 启用 | 几何 | Python 兼容 |
| SHAFT_AXIAL_BLIND_HOLE | 轴向盲孔 | axial_blind_hole | axial_blind_holes | 启用 | 几何 | P5 JS 影子实现 |
| SHAFT_AXIAL_CONICAL_BLIND_HOLE | 轴向锥底盲孔 | axial_conical_blind_hole | shaft_catalog.axial_conical_blind_holes | — | 几何 | Python 兼容 |
| SHAFT_FLAT | 扁位平面 | shaft_milled_flat | shaft_flats | 启用 | 几何 | Python 兼容 |
| SHAFT_CHAMFER | 端部倒角 | shaft_end_chamfer | end_chamfers | 启用 | 几何 | P5 JS 影子实现 |
| SHAFT_INTEGRAL_EYE | 整体单耳 | integral_eye | ear_features | 启用 | 几何 | Python 兼容 |
| SHAFT_EYE_HOLE | 单耳通孔 | eye_through_hole | ear_features | 启用 | 几何 | Python 兼容 |
| SHAFT_FORK_EARS | 整体叉耳 | fork_ears | ear_features | 启用 | 几何 | Python 兼容 |
| SHAFT_FORK_SLOT | 开口叉槽 | fork_slot | ear_features | 启用 | 几何 | Python 兼容 |
| SHAFT_FORK_HOLES | 叉耳同轴孔 | fork_coaxial_holes | ear_features | 启用 | 几何 | Python 兼容 |
| SHAFT_ROUND_KEYWAY | 圆端键槽 | round_ended_keyway | round_keyways | 启用 | 几何 | P5 JS 实现，已通过切换验收（ACC-P05-KEYWAY-001） |
| SHAFT_INTERSECTING_OIL_HOLES | 相交油孔与轴向深孔 | intersecting_oil_holes | intersecting_oil_holes | 启用 | 几何 | Python 兼容 |
| SHAFT_STEPPED_AXIAL_BORE | 轴向多段内孔 | stepped_axial_bore | axial_stepped_bores | — | 几何 | Python 兼容 |
| SHAFT_CONICAL_BORE_WITH_PORT | 锥底轴向孔与连通侧孔 | conical_bore_with_port | conical_bore_port | — | 几何 | Python 兼容 |
| SHAFT_ROUNDED_FLATS_BAND | 圆角对扁台阶 | rounded_opposed_flats_band | rounded_bands | — | 几何 | Python 兼容 |
| SHAFT_EDGE_FILLET | 独立过渡圆角 | shaft_edge_fillet | independent_rounds | — | 几何 | Python 兼容 |
| SHAFT_EDGE_CHAMFER | 独立过渡倒角 | shaft_edge_chamfer | independent_transitions | — | 几何 | Python 兼容 |
| SHAFT_TRANSVERSE_BORE_PAIR | 横向同轴孔组 | transverse_coaxial_bores | transverse_bore_pairs | — | 几何 | Python 兼容 |
| SHAFT_ROUNDED_RADIAL_SLOT | 径向圆角开口槽 | rounded_radial_slot | rounded_radial_slots | — | 几何 | Python 兼容 |
| SHAFT_RECESSED_RADIAL_WINDOW | 带径向贯通窗口的复合凹槽 | recessed_radial_window | recessed_radial_windows | — | 几何 | Python 兼容 |
| PISTON_ROD_OPPOSED_WRENCH_FLATS | 双扁扳手位 | opposed_wrench_flats | shaft_flats | — | 几何 | Python 兼容 |
| PISTON_ROD_SINGLE_EYE_END | 整体单耳与销通孔 | single_eye_end | ear_features | — | 几何 | Python 兼容 |
| PISTON_ROD_CLEVIS_END | 整体叉耳、叉槽与同轴销孔 | clevis_end | ear_features | — | 几何 | Python 兼容 |
| SHAFT_EXTERNAL_CONE | 外圆锥面 | external_cone | shaft_catalog.external_cones | — | 几何 | P5 JS 影子实现 |
| SHAFT_AXIAL_THROUGH_HOLE | 轴向通孔 | axial_through_hole | shaft_catalog.through_axial_bores | — | 几何 | Python 兼容 |
| SHAFT_INCLINED_HOLE | 斜孔 | inclined_hole | shaft_catalog.simple_shaft_holes | — | 几何 | Python 兼容 |
| SHAFT_INTERNAL_ANNULAR_GROOVE | 内环槽 | internal_annular_groove | shaft_catalog.internal_annular_grooves | — | 几何 | P5 JS 影子实现 |
| SHAFT_CENTER_HOLE_CANDIDATE | 中心孔候选 | center_hole_candidate | shaft_catalog.center_hole_candidates | — | 候选／待核用途 | P5 JS 几何候选，用途仍待核 |
| SHAFT_KEYWAY_CANDIDATE | 轴向键槽候选 | keyway_candidate | shaft_slots.flat_slots | 启用 | 几何 | P2 JS 实现，已通过切换验收 |
| SHAFT_AXIAL_OPEN_SLOT | 轴向开口槽 | axial_open_slot | shaft_slots.flat_slots + cylindrical_slot_candidates | 启用 | 几何 | P2 JS 实现，平面槽底与圆柱槽底两种变体 |
| SHAFT_TRANSVERSE_SLOT | 横向槽 | transverse_slot | shaft_slots.flat_slots | — | 几何 | Python 兼容 |
| SHAFT_RECTANGULAR_POCKET | 矩形型腔 | rectangular_pocket | shaft_pockets.pocket_cavities → pockets | — | 几何 | Python 兼容 |
| SHAFT_CIRCULAR_POCKET | 圆形型腔 | circular_pocket | shaft_pockets.circular_pockets | — | 几何 | Python 兼容 |
| SHAFT_POLYGONAL_WRENCH_SEAT | 多边形扳手位 | polygonal_wrench_seat | shaft_outer_profiles.polygonal_seats → outer_profiles | — | 几何 | Python 兼容 |
| SHAFT_IRREGULAR_OUTER_PROFILE | 异形外轮廓 | irregular_outer_profile | shaft_outer_profiles.irregular_profiles → outer_profiles | — | 几何 | Python 兼容 |
| SHAFT_LOCAL_BOSS | 局部凸台 | local_boss | shaft_catalog.local_bosses | — | 几何 | Python 兼容 |
| SHAFT_FREEFORM_REGION | 自由曲面区域 | freeform_region | shaft_outer_profiles.freeform_regions → outer_profiles | — | 几何 | Python 兼容 |
| SHAFT_STEPPED_SHAFT | 阶梯轴 | stepped_shaft | shaft_catalog.stepped_shaft | — | 几何 | Python 兼容 |
| SHAFT_HOLLOW_SHAFT | 空心轴 | hollow_shaft | shaft_catalog.hollow_shaft | — | 几何 | Python 兼容 |
| SHAFT_KEYED_SHAFT | 带键槽轴 | keyed_shaft | shaft_combinations.keyed_shaft | — | 几何 | P2 JS 影子实现 |
| SHAFT_SHAFT_WITH_FLATS | 带扁位轴 | shaft_with_flats | shaft_catalog.shaft_with_flats | — | 几何 | P5 JS 影子实现 |
| SHAFT_INTERSECTING_OIL_PASSAGES_CANDIDATE | 交叉油道轴候选 | intersecting_oil_passages_candidate | shaft_combinations.intersecting_oil_passages | — | 候选／待核用途 | P5 JS 几何候选，用途仍待核 |
| SHAFT_THREADED_PISTON_ROD_CANDIDATE | 带螺纹活塞杆候选 | threaded_piston_rod_candidate | shaft_combinations.threaded_piston_rod | — | 候选／待核用途 | Python 兼容 |
| SHAFT_BALL_END | 球面/球头 | ball_end | shaft_catalog.ball_ends | — | 几何 | Python 兼容 |
| SHAFT_ECCENTRIC_JOURNAL | 偏心外圆/轴颈 | eccentric_journal | shaft_catalog.eccentric_journals | — | 几何 | P5 JS 影子实现 |
| SHAFT_ROUND_BOTTOM_ANNULAR_GROOVE | 圆弧底环槽 | round_bottom_annular_groove | shaft_catalog.round_bottom_annular_grooves | — | 几何 | Python 兼容 |
| SHAFT_OFFSET_TRANSVERSE_HOLE | 偏置横孔 | offset_transverse_hole | shaft_catalog.simple_shaft_holes | — | 几何 | Python 兼容 |
| SHAFT_COUNTERBORED_HOLE | 平底沉孔/柱形沉孔 | counterbored_hole | shaft_catalog.counterbored_holes | — | 几何 | P5 JS 影子实现 |
| SHAFT_INTERNAL_SHOULDER_OR_FLOOR | 内部台肩/孔底 | internal_shoulder_or_floor | shaft_catalog.internal_shoulders_and_floors | — | 几何 | P5 JS 影子实现 |
| SHAFT_NON_CIRCULAR_HOLE | 非圆孔 | non_circular_hole | shaft_pockets.pocket_cavities → pockets | — | 几何 | Python 兼容 |
| SHAFT_HOLE_PATTERN | 孔阵列/孔组 | hole_pattern | shaft_combinations.hole_patterns | — | 几何 | P5 JS 影子实现 |
| SHAFT_INCLINED_SLOT | 斜向槽 | inclined_slot | shaft_slots.flat_slots | — | 几何 | Python 兼容 |
| SHAFT_THROUGH_POCKET_OR_WINDOW | 贯通型腔/窗口 | through_pocket_or_window | shaft_pockets.pocket_cavities → pockets | — | 几何 | Python 兼容 |
| SHAFT_LOCAL_STEPPED_FLAT | 局部台阶平面/阶梯槽 | local_stepped_flat | shaft_outer_profiles.stepped_flats → outer_profiles | — | 几何 | Python 兼容 |
| SHAFT_LOCAL_INCLINED_FLAT | 非回转局部斜面 | local_inclined_flat | shaft_outer_profiles.inclined_flats → outer_profiles | — | 几何 | Python 兼容 |
| SHAFT_COMPOUND_SHAFT | 多特征复合轴 | compound_shaft | shaft_combinations.compound_shaft | — | 几何 | P5 JS 影子实现，已通过切换验收 |
| SHAFT_METRIC_INTERNAL_THREAD | 公制普通内螺纹（M） | metric_internal_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_METRIC_EXTERNAL_THREAD | 公制普通外螺纹（M） | metric_external_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_UNC_INTERNAL_THREAD | 统一制粗牙内螺纹（UNC） | unc_internal_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_UNC_EXTERNAL_THREAD | 统一制粗牙外螺纹（UNC） | unc_external_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_UNF_INTERNAL_THREAD | 统一制细牙内螺纹（UNF） | unf_internal_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_UNF_EXTERNAL_THREAD | 统一制细牙外螺纹（UNF） | unf_external_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_UNEF_INTERNAL_THREAD | 统一制特细牙内螺纹（UNEF） | unef_internal_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_UNEF_EXTERNAL_THREAD | 统一制特细牙外螺纹（UNEF） | unef_external_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_G_INTERNAL_THREAD | 非螺纹密封圆柱管内螺纹（G） | g_internal_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_G_EXTERNAL_THREAD | 非螺纹密封圆柱管外螺纹（G） | g_external_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_RP_INTERNAL_THREAD | 螺纹密封圆柱管内螺纹（Rp） | rp_internal_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_RC_INTERNAL_THREAD | 螺纹密封圆锥管内螺纹（Rc） | rc_internal_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_R_EXTERNAL_THREAD | 螺纹密封圆锥管外螺纹（R） | r_external_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_NPT_INTERNAL_THREAD | 美制圆锥管内螺纹（NPT） | npt_internal_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_NPT_EXTERNAL_THREAD | 美制圆锥管外螺纹（NPT） | npt_external_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_NPTF_INTERNAL_THREAD | 美制干密封圆锥管内螺纹（NPTF） | nptf_internal_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_NPTF_EXTERNAL_THREAD | 美制干密封圆锥管外螺纹（NPTF） | nptf_external_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_TRAPEZOIDAL_INTERNAL_THREAD | 公制梯形内螺纹（Tr） | trapezoidal_internal_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| SHAFT_TRAPEZOIDAL_EXTERNAL_THREAD | 公制梯形外螺纹（Tr） | trapezoidal_external_thread | shaft_threads.threads | — | PMI 证据 | 保留证据路径 |
| PISTON_ROD_THREADED_END_WITH_FLATS | 杆端螺纹与扳手扁位 | threaded_end_with_flats | — | — | 图纸核对 | 保留证据路径 |
| PISTON_ROD_THREADED_END_WITH_LOCK_SLOT | 端部外螺纹与横向防松凹沟 | threaded_end_with_lock_slot | — | — | 图纸核对 | 保留证据路径 |
| SHAFT_UNDERCUT_CANDIDATE | 退刀槽/越程槽候选 | undercut_candidate | — | — | 图纸核对 | 保留证据路径 |
| SHAFT_COUNTERSUNK_HOLE | 沉头孔 | countersunk_hole | — | — | 图纸核对 | 保留证据路径 |
| SHAFT_INTERNAL_TAPERED_HOLE | 内锥孔 | internal_tapered_hole | — | — | 图纸核对 | 保留证据路径 |
| SHAFT_INTERNAL_THREAD | 内螺纹孔 | internal_thread | — | — | 图纸核对 | 保留证据路径 |
| SHAFT_SPLINE_CANDIDATE | 花键候选 | spline_candidate | — | — | 图纸核对 | 保留证据路径 |
| SHAFT_TOOTH_GROOVES | 齿形槽 | tooth_grooves | — | — | 图纸核对 | 保留证据路径 |
| SHAFT_EXTERNAL_THREAD | 外螺纹 | external_thread | — | — | 图纸核对 | 保留证据路径 |
| SHAFT_CROWNED_PROFILE | 外圆弧轮廓/冠形面 | crowned_profile | — | — | 图纸核对 | 保留证据路径 |
| SHAFT_OPEN_ANNULAR_RECESS | 单侧开放环形凹部 | open_annular_recess | — | — | 图纸核对 | 保留证据路径 |
| SHAFT_CURVED_OR_HELICAL_SLOT | 曲线/螺旋槽 | curved_or_helical_slot | — | — | 图纸核对 | 保留证据路径 |

## P4 选面算法维护

| 对象 | 选面处理 | 迁移状态 |
| --- | --- | --- |
| 已正确识别的既有编码 | 展示原有实例、完整面组与交叠证据 | 沿用上表状态 |
| 已发布的动态自动算法 | 确认修订，绑定正式基准版本并复用发布门槛 | 支持新增版本 |
| 暂由兼容 Python 识别器处理的编码 | 匹配实例、定位并确认目标 | 正式切换仍须通过对应迁移验收 |
| PMI、图纸和人工证据类 | 提供已关联证据 | 保留对应证据和人工核对路径 |
| 未注册的新编码 | 从选面生成 JavaScript 草稿 | 原模型选面测试、独立正反例和审核通过后进入新作业动态计划 |
| `FIXTURE_WIDE_PLANAR_FACE` | 合成 STEP 专项验收编码 | 仅用于测试数据目录 |

## P5 切换机制与验收状态

按编码切换实现的能力在 P5 首批打通。发布计划中的动态定义可声明 `migration.cutover`，该声明必须携带验收编号；`published_recognition.py` 据此把对应编码交给 JavaScript 接管，`legacy_recognition.py` 停止执行该编码的 Python 识别器，`feature_engine.run_plan` 同时取消它的旧面归属保护。引擎不可用或运行镜像不匹配时，计划自动放弃切换并回退到兼容识别器，避免正式结果缺特征。

切换验收由 `migration_acceptance.py` 在隔离目录执行两次真实解析：基线保留全部旧识别器并试运行候选脚本，切换态按发布计划退役目标编码。四项检查全部通过才算验收成功：候选与旧实现结果一致、切换后候选仍在且面归属不变、其余编码无缺失或额外结果、切换态不需要复核。

| 编码 | 样件 | 验收编号 | 结果 | 说明 |
| --- | --- | --- | --- | --- |
| SHAFT_COMPOUND_SHAFT | P05_compound | ACC-P05-COMPOUND-001 | 通过 | 旧实现 1 条、切换后 1 条，面无差异，其余 13 个标识编码无变化 |
| SHAFT_KEYWAY_CANDIDATE | P06_flat_keyway | ACC-P06-KEYWAY-001 | 通过 | 平底矩形键槽 8×6×70、一端开口；旧实现 1 条、切换后 1 条，面无差异，其余编码无变化，切换态不需要复核 |
| SHAFT_RING_GROOVE | P01_wrench_flats | ACC-P01-RING-001 | 通过 | 槽底归属改为公共几何能力后重跑：旧实现 1 条、切换后 1 条，面无差异，外圆／肩面／阶梯轴不再多出结果，切换态不需要复核 |
| SHAFT_EXTERNAL_CYLINDER | P01_wrench_flats | ACC-P01-CYLINDER-001 | 通过 | 旧实现 3 条、切换后 3 条，面无差异，其余编码（含带扁位轴、阶梯轴）无变化，切换态不需要复核 |
| SHAFT_EXTERNAL_CYLINDER | P05_compound | ACC-P05-CYLINDER-001 | 通过 | 复合轴样件重复验证，旧实现 4 条、切换后 4 条，其余 20 余个编码无变化 |
| SHAFT_FACE | P05_compound | ACC-P05-FACE-001 | 通过 | 旧实现 2 条、切换后 2 条，面无差异，其余编码无变化 |
| SHAFT_ROUND_KEYWAY | P05_compound | ACC-P05-KEYWAY-001 | 通过 | 旧实现 1 条、切换后 1 条，面无差异；复合轴与带键槽轴的子特征引用随切换重新编号但身份一致 |
| SHAFT_RADIAL_HOLE | P02_radial_holes | ACC-P02-RADIAL-001 | 通过 | 旧实现 1 条、切换后 1 条，面无差异，其余编码无变化 |

反向用例证明门禁不是恒真：`SHAFT_RING_GROOVE` 在按编码退役旧识别器后，曾因槽底面失去归属而让外圆、肩面、阶梯轴多出结果，验收如实判定失败并阻止发布。该问题的解决方式是把槽底归属提取为公共几何能力，而不是放宽验收。

## 治理库发布状态

上表的验收编号是人工批次编号；实际投产以治理库（`frontend/src/api/data/feature-governance.json`）中的发布版本为准。六个编码已各自发布 v1，每个版本都携带 `migration.cutover`、`acceptanceId` 与镜像 `runtimeId`（`sha256:a57fe601…`，即 `cad-recognition-worker:p5`），验收记录由治理接口在本地容器内真实执行，每个编码覆盖两个不同模型：

| 编码 | 版本 | 验收样件 | 治理验收编号 |
| --- | --- | --- | --- |
| SHAFT_ROUND_KEYWAY | 1 | P05_compound、P01_wrench_flats | ee432015-6b11-4281-8198-54a01925eb0f |
| SHAFT_RING_GROOVE | 1 | P01_wrench_flats、P05_compound | 8caa3c49-6fe1-4010-91ef-2a02466f10ad |
| SHAFT_EXTERNAL_CYLINDER | 1 | P01_wrench_flats、P05_compound | 8bbec105-1717-431b-a556-964c248c7b48 |
| SHAFT_FACE | 1 | P05_compound、P01_wrench_flats | be7488d1-4db2-4967-b6c4-8e0d5393dd2f |
| SHAFT_RADIAL_HOLE | 1 | P02_radial_holes、P05_compound | f502abdb-3f9c-42af-a3d1-9fe28c9c144c |
| SHAFT_KEYWAY_CANDIDATE | 1 | P06_flat_keyway、P05_compound | c19a6a93-b0dd-412a-82c7-51a6588f8c68 |

发布这批版本时修正了验收口径：切换验收必须把**当前全部已发布算法**一起放进两份计划，只隔离候选本身。否则候选若读取其它已切换算法的输出（例如平底键槽用圆端键槽的槽底做排除），孤立验收会得到与生产不同的结论。P06 样件的旧识别设置原本只开启键槽相关定义，也已对齐为与当前特征库一致的全开设置，避免两侧开关不同造成的假差异。

## P5 公共几何能力：槽底与槽壁归属

环槽的"哪些面归这个槽"原先只存在于 `ring_groove` 的识别结果里：外圆、肩面、端面在识别时读取 `matches` 中已有的环槽行来排除槽底与槽壁，一旦环槽识别器退役，这些面就重新变成外圆或肩面。现在改为独立几何事实：

- `groove_ownership.py` 从实测边界推导闭合外圆环槽，返回 `groove_candidates`（面组与测量值）和 `accepted_grooves`（按定义阈值过滤）。
- `ring_groove.py` 退化为薄封装，识别器与归属使用同一份候选，不可能出现"识别出一个槽、却归属另一批面"。
- `analyze.py` 每次解析计算一次归属，并把它传给外圆、端面、肩面识别器；这些识别器不再要求环槽的识别结果存在。
- `GeometryContext` 将归属发布为 `grooveOwnership`（`floors`/`walls`），`geometry-api.json` 已登记该操作。`external-cylinder.js` 与 `terminal-face.js` 直接读取它，不再把 `SHAFT_RING_GROOVE` 声明为 JavaScript 依赖。

## P5 切换前置执行

一个编码退役后，仍由 Python 实现的组合类识别器（阶梯轴、带扁位轴、带键槽轴、复合轴、孔阵列）需要读取它此前产出的子特征。`published_recognition.prefetch` 因此先执行"不需要旧识别器结果"的已切换算法，把结果按最终标识注入 `LegacyRecognition`，再让 Python 识别器按原顺序运行；正式计划通过 `run_plan(precomputed=…)` 复用同一批行，不重复执行、不重复编号。测试用 `verify_batch.py` 在同一份发布计划下比较三个样件的完整特征集，差异必须为零。

## P5 迁移统计

62 个几何、组合及派生定义中，6 个有 P2 影子实现（含平底矩形轴向键槽与轴向开口槽），12 个增补 P5 影子实现，42 个仍只有 Python 兼容实现。20 个影子实现中 6 个已完成切换验收、已在治理库发布 v1（`SHAFT_KEYWAY_CANDIDATE`、`SHAFT_RING_GROOVE`、`SHAFT_ROUND_KEYWAY`、`SHAFT_EXTERNAL_CYLINDER`、`SHAFT_FACE`、`SHAFT_RADIAL_HOLE`），其余保留原生产路径。同一编码的 JS 源码、配置、角色与输出类型列在 `backend/cad-analysis/shadow-algorithms/manifest.json`。31 个 PMI 螺纹及图纸参考定义保留证据与人工核对流程。

性能仍是全量切换的主要约束。同一 P06 样件上 `SHAFT_KEYWAY_CANDIDATE` 的旧识别耗时 0.025 秒，隔离容器单条执行 3.58 秒；进程内 Node 沙箱单条约 0.4 秒。按 62 个编码估算，当前每个算法独立启容器的执行方式会使单个作业增加数分钟，需先完成容器复用或单容器批量执行，再扩大切换批次。本地发布计划上限已从 8 条调整为 32 条，与引擎单计划上限一致。
