# 加工特征算法迁移清册

基线提交 `4155ea9`。93 个去重编码包含 62 个几何/组合/派生条目、19 个 PMI 螺纹条目和 12 个图纸参考条目。本地 JSON 覆盖其中 16 个，其他自动定义使用静态默认配置。规则函数按 `analyze.py` 的调度核对，函数短名可在该文件的 import 中定位。首批槽同时列出圆端键槽和轴向键槽候选，两项保持各自的语义。

P1 的可信 Python 兼容适配保留各编码原有识别顺序和结果。独立容器试运行支持 JS 声明这些旧算法作为依赖。下表仍记录各编码的实际迁移状态，试运行编码不进入正式定义清册。

P3 的动态治理可以对新编码保存草稿、回归、独立审核并发布不可变版本。既有兼容编码仍以本表的迁移验收状态为准，P3 未切换这些编码的识别实现。

| 编码 | 名称 | 结果类型 | 当前实现 | JSON 覆盖 | 证据模式 | 迁移状态 |
| --- | --- | --- | --- | --- | --- | --- |
| SHAFT_RING_GROOVE | 外圆环槽 | ring_groove | ring_groove.ring_grooves | 启用 | 几何 | P2 JS 影子实现 |
| SHAFT_RADIAL_HOLE | 径向通孔 | radial_through_hole | radial_hole.radial_holes | 启用 | 几何 | P2 JS 影子实现 |
| SHAFT_RADIAL_BLIND_HOLE | 径向盲孔 | radial_blind_hole | radial_hole.radial_blind_holes | 启用 | 几何 | Python 兼容 |
| SHAFT_EXTERNAL_CYLINDER | 外圆 | shaft_external_surface | shaft_turning.shaft_external_surfaces | 启用 | 几何 | P2 JS 影子实现 |
| SHAFT_BOSS_INTERRUPTED_CYLINDER | 带凸台外圆 | boss_interrupted_cylinder | shaft_turning.shaft_external_surfaces | — | 几何 | Python 兼容 |
| SHAFT_FACE | 端面 | shaft_end_face | rounded_terminal_faces | 启用 | 几何 | P2 JS 影子实现 |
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
| SHAFT_ROUND_KEYWAY | 圆端键槽 | round_ended_keyway | round_keyways | 启用 | 几何 | P2 JS 影子实现 |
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
| SHAFT_KEYWAY_CANDIDATE | 轴向键槽候选 | keyway_candidate | shaft_slots.flat_slots | — | 几何 | Python 兼容，供 P2 组合依赖 |
| SHAFT_AXIAL_OPEN_SLOT | 轴向开口槽 | axial_open_slot | shaft_slots.flat_slots | — | 几何 | Python 兼容 |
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
| SHAFT_COMPOUND_SHAFT | 多特征复合轴 | compound_shaft | shaft_combinations.compound_shaft | — | 几何 | P5 JS 影子实现 |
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

## P5 迁移统计

62 个几何、组合及派生定义中，6 个有 P2 影子实现，12 个增补 P5 影子实现，44 个仍只有 Python 兼容实现。18 个影子实现均保留原生产路径，尚未切换。同一编码的 JS 源码、配置、角色与输出类型列在 `backend/cad-analysis/shadow-algorithms/manifest.json`。31 个 PMI 螺纹及图纸参考定义保留证据与人工核对流程。
