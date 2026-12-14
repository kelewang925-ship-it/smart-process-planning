# CAD 双引擎 V2 重构 S5 开发目标与验收清单

基线是 `codex/cad-dual-engine-s4-review` 的 `93e50ce`。开工工作区已有 G08 管理和诊断改动，以及 A092 文件迁移。S5 复用已有识别库、治理、解析编排和规范几何编号。厂内资料及识别产物仅在本机验证。

| Goal ID / 目标 | 已有实现与问题 | 涉及文件、技术路线与输入输出 | 参考 | 验收与当前证据 |
| --- | --- | --- | --- | --- |
| S5-G01 能力审查 | 库定义、Python 兼容、JS 影子及已发布版本并存。需核对定义与执行能力。 | 审查 `analyze.py`、`legacy_recognition.py`、影子 manifest、治理库和解析助手。按编码关联定义、识别路由、依赖与治理。 | 迁移清册、CAD-EXT-06 | 按实际配置生成能力矩阵，记录可追溯证据。已核对。81 个定义、62 条几何/组合路径、19 条 PMI 路径、20 个 JS 清单条目、6 个已发布版本。详见逐编码矩阵。 |
| S5-G02 CATIA 提示参与识别 | 已有冻结提示与 `nativeHints()`。尚缺独立真值支持的增益。 | 在隔离试识别层消费提示及现有规范几何，产出候选与 A/B 证据。 | S4 多源融合方案 | 无确认面的提示仅用于复核引导。历史证据 A/B，制造增益需工艺员证据。开发部分验证。A092 真实历史 A/B 为 51 个现有实例增加复核线索，制造增益缺人工真值，待验收。 |
| S5-G03 Quiddity 影子识别 | CAD-EXT-06 已定义 Q1，当前解析只运行现有正式计划。 | `services/quiddity-adapter` 独立进程读取同一 STEP，本地返回原始报告和明确运行状态。 | Quiddity 固定版本、schema 和信任契约 | 独立安装、上游与厂内样件实跑、旧协议兼容及超时降级。本机验证。0.7.2 离线安装，Python/CLI、上游 104 项及公开协议覆盖通过。G08 独立健康卡片已接入本地工作区，版本、合成样件、权限和停用降级已验证。厂内 AP214 及 AP203 ed2 已通过 A092 补验，AP203 按现用 Edition 2 验收。 |
| S5-G04 几何身份对齐 | OCCT 已有规范注册表和 PMI STEP 实体回查。 | 使用同一输入摘要和 STEP 实体身份，输出外部实体到规范面的匹配及歧义。 | Quiddity face accounting、S3 映射方案 | 验证一对一及歧义阻断，明确未解决覆盖关系。开发部分验证。979 面唯一实体及几何核对通过。未解决拆合、语义歧义和拓扑冲突保留候选。 |
| S5-G05 语义和差异 | 现有影子迁移验收侧重同编码切换。 | 使用外部类型表、几何集合和可比尺寸，输出按实例分类的差异及双方原始证据。 | Quiddity schema、加工特征库 | 参数、类型、归属、拒识和不可比用例。开发验证。批测差异见 POC，参数与角色冲突由定向用例覆盖，扩展语义和工艺员确认待持续完善。 |
| S5-G06 公共几何能力 | `topology.py`、`geometry_registry.py`、`GeometryContext` 有邻接和精确查询基础。 | 在公共几何层补充按规范 ID 查询的邻接图能力，经既有受限接口提供。 | Analysis Situs 开源 AAG | 开发部分验证。邻接图、连通簇、中点夹角和平面直边凹凸定向用例通过。曲边凹凸、全边连续性和子图匹配待扩展。 |
| S5-G07 差异到治理 | 已有多选面、解析助手、试运行、审核和发布流程。 | 工作台展示当前作业影子证据、未覆盖面并复用选面与现有草稿流程。 | 现有 P4 治理流程 | 已通过回环 HTTP 预设回复、Docker R5 正反例与历史冲突、审核及临时库发布测试。210 mm² 样件在 200 和 220 mm² 两个阈值下分别命中与排除。外部识别仅作候选，真实本机模型联调待验。 |
| S5-G08 批量验证 | 本地有真实 STEP、历史采集、合成夹具与 NIST 公开样件。 | 使用输入清单和本机临时作业，输出可筛选差异、未覆盖面及耗时。 | NIST MBE 测试数据 | 10–30 个唯一真实或公开样件，报告兼容性及失败。用封存发布计划在 Docker R5 回放 15 件唯一 STEP，均生成分析结果，Quiddity 首轮 14 件成功，超时的历史版 A092 单件复跑成功。准确率仍需独立人工真值。 |
| S5-G09 AAGNet 专项 POC | P1 可选。 | 审查代码、权重、数据及推理依赖，环境允许时隔离执行。 | AAGNet、MFInstSeg | 预测仅作候选。技术参考。已定位源码固定版本和数据、模型入口，未运行推理。 |
| S5-G10 S6 制造契约 | `manufacturingModel.js` 已按审核状态投影工艺事实。 | 保存已关联的本作业影子证据摘要及复核状态，在现有模型中关联候选。 | manufacturing-model-v2 schema | 验证旧作业兼容，影子、候选及未决冲突不进入确定事实。开发验证。证据挂载当前作业，定向回归确认候选和影子差异未进入规划事实。 |

## S5 补验资料交接

### 真实解析助手联调

2026-12-14 核对系统中启用的开发解析助手，定义 ID 与用户提供的配置一致。新增 `CAD_GOV_TEST_SYNTHETIC_AGENT=1` 独立模式，不与 `CAD_GOV_TEST_LIVE` 或历史路径混用。仅向已配置的助手发送两道固定合成题，收到的源码在本机经原有建议校验、临时治理库和 R5 回放。该模式没有发送实际作业提示，也不能证明厂内数据可交给当前上游处理。

本机已绑定启用中的非生产 CAD 解析助手，已有定义 ID。开发代理上游和绑定的连接地址仍指向非本机服务。需要管理员确认实际执行推理的本机服务，将开发网关、代理上游和该助手的连接地址指向本机处理链，确保连接匹配现有网关允许的端点。若本机服务使用另一份助手定义，请同步绑定该定义。令牌只在本机配置。不能通过隐去代理配置将外部转发当成本机推理。

在 `frontend` 目录运行 `npx vitest run src/api/featureGovernanceIntegration.test.js`。各模式均使用临时治理库和锁定 R5 镜像。配置 `CAD_GOV_TEST_PYTHON`、`CAD_GOV_TEST_DOCKER`、`CAD_GOV_TEST_IMAGE` 和 `CAD_QUIDDITY_TEST_PYTHON`，分别指向 CAD 解释器、Docker 客户端、锁定镜像 ID 和独立 Quiddity 解释器。

| 模式 | 环境设置 | 验收边界 |
| --- | --- | --- |
| 回环服务 | 不设置 `CAD_GOV_TEST_LIVE` | 通过本机 HTTP 和 SSE 传输预设算法，覆盖鉴权、分段回复、正反件、审核和版本治理。 |
| 历史冲突 | 在回环模式追加 `CAD_GOV_TEST_CONFLICT_STEP` 与 `CAD_GOV_TEST_CONFLICT_SHA256` | 复跑封存冲突件和省略冲突件的子集。历史件仅在本机回归使用。 |
| 真实模型 | 单独设置 `CAD_GOV_TEST_LIVE=1`，不传历史路径 | 从开发配置及现有 CAD 解析助手绑定读取连接。预检不通过即失败，无预设回复兜底。只用合成正例、反例及两版阈值之间的样件，检查两次生成、试识别、审核、测试库发布、回滚及停用。 |

### 当前输入范围（2026-12-14）

厂内交付物为 `CATPart/` 中的 CATIA 原件。当前只验收 CATPart 及 AP203（实测 Edition 2）和 AP214 导出。无需补 AP203 第一版。旧包内 AP242 是代码生成的派生文件，后续有更高协议生产输入时再扩展。

| 状态 | 资料 | 验收用途 |
| --- | --- | --- |
| 已验 | 203 目录的 A092，导出器声明 AP203 Edition 2，文件头为 AP203 MIM LF。 | 与历史输入逐字节摘要一致，复跑成功，不重复计入唯一样件。 |
| 已验 | 214 目录的 A092，CATIA V5R20，文件头为 `AUTOMOTIVE_DESIGN`。 | 完成首份厂内 AP214 与 AP203 ed2 对照。 |
| 实机采集通过，算法待复核 | `CATPart/` 下 6 份原件 | 均实机上传、采集原生证据、自动导出 AP214、经 OCCT 建模及原生融合。E008 重新上传完成，A092 影子识别离线补验。已发布算法执行异常详见阶段报告。 |

以原件 SHA-256 和同作业导出记录确认来源，禁止根据同名文件直接继承映射和审核结论。厂内文件和派生产物仅在授权本机或内网保存。

### A092-0003 人工真值

2026-12-14 用户确认暂无法提供。保留待验状态。两次导出的一致性不用于计算制造准确率。

优先使用已封存的 A/B 作业 `d6883d39-210b-4857-8cdf-4591281b31d4`，该作业有 213 个规范面，输入 SHA-256 为 `5cf1e6ac9525581cdad8d914c42789880e68f982bfbd95a32b00f9586c843fe4`。同名原始生产 STEP 的摘要不同。若工艺员核对的是另一版，请给出实际 STEP 路径及图纸版次，面号以该文件对应作业为准。

| 人工项 | 需要提供的内容 |
| --- | --- |
| 首批标注范围 | 优先完整标注一个能体现 CATIA 提示的特征编码，例如独立过渡圆角，再标注或确认没有一个容易混淆的类别，例如已被环槽或端面认领的圆角。只有完整标注的编码用于精确率、召回率和 F1。 |
| 每个真实实例 | 实例编号、真实加工特征名称或现有编码、全量规范面号，以及各面的角色。圆角应区分圆角面与支撑面，环槽应区分槽底和两侧槽壁，孔应区分孔壁、底面和开口。 |
| 尺寸与依据 | 关键尺寸、单位、允许偏差、独立图纸或工艺卡编号及版次。无规范面号时，可交付标注截图，并带视图方向、尺寸定位及跨面界线，之后在固定 STEP 上核对规范面。 |
| 反例及不确定项 | 写明外形相似却属于其他加工特征的面组及原因。无法从资料判断的范围标为待核。 |
| 签认 | 工艺员、日期、参考资料和已完整标注的加工特征编码。只有抽样核对时，记录实例是否正确与面对应情况。 |

一个可独立核对的实例可用于验收单案例。要证明识别改善，需在同一 STEP 和同一算法配置下比较开关提示后的结果，并由人工标注判定实例类型、面集合、角色或尺寸是否更准确。

## S5-G01 逐编码能力矩阵

识别路径按当前分析器、影子脚本与治理库种子核对。发布版本范围为仓库快照，实际部署状态需从治理接口读取。Python 列表示代码路径，实际识别仍取决于阈值、证据、样件及作业级配置。

| 编码 | 定义 | Python 路径 | JS 清单 | 已发布版本 |
| --- | --- | --- | --- | --- |
| SHAFT_RING_GROOVE | 外圆环槽 | 几何 / 组合 | ring-groove.js | 1 |
| SHAFT_RADIAL_HOLE | 径向通孔 | 几何 / 组合 | radial-hole.js | 1 |
| SHAFT_RADIAL_BLIND_HOLE | 径向盲孔 | 几何 / 组合 | — | — |
| SHAFT_EXTERNAL_CYLINDER | 外圆 | 几何 / 组合 | external-cylinder.js | 1 |
| SHAFT_BOSS_INTERRUPTED_CYLINDER | 带凸台外圆 | 几何 / 组合 | — | — |
| SHAFT_FACE | 端面 | 几何 / 组合 | terminal-face.js | 1 |
| SHAFT_SHOULDER_FACE | 台阶肩面 | 几何 / 组合 | — | — |
| SHAFT_AXIAL_BLIND_HOLE | 轴向盲孔 | 几何 / 组合 | axial-blind-hole.js | — |
| SHAFT_AXIAL_CONICAL_BLIND_HOLE | 轴向锥底盲孔 | 几何 / 组合 | — | — |
| SHAFT_FLAT | 扁位平面 | 几何 / 组合 | — | — |
| SHAFT_CHAMFER | 端部倒角 | 几何 / 组合 | end-chamfer.js | — |
| SHAFT_INTEGRAL_EYE | 整体单耳 | 几何 / 组合 | — | — |
| SHAFT_EYE_HOLE | 单耳通孔 | 几何 / 组合 | — | — |
| SHAFT_FORK_EARS | 整体叉耳 | 几何 / 组合 | — | — |
| SHAFT_FORK_SLOT | 开口叉槽 | 几何 / 组合 | — | — |
| SHAFT_FORK_HOLES | 叉耳同轴孔 | 几何 / 组合 | — | — |
| SHAFT_ROUND_KEYWAY | 圆端键槽 | 几何 / 组合 | round-keyway.js | 1 |
| SHAFT_INTERSECTING_OIL_HOLES | 相交油孔与轴向深孔 | 几何 / 组合 | — | — |
| SHAFT_STEPPED_AXIAL_BORE | 轴向多段内孔 | 几何 / 组合 | — | — |
| SHAFT_CONICAL_BORE_WITH_PORT | 锥底轴向孔与连通侧孔 | 几何 / 组合 | — | — |
| SHAFT_ROUNDED_FLATS_BAND | 圆角对扁台阶 | 几何 / 组合 | — | — |
| SHAFT_EDGE_FILLET | 独立过渡圆角 | 几何 / 组合 | — | — |
| SHAFT_EDGE_CHAMFER | 独立过渡倒角 | 几何 / 组合 | — | — |
| SHAFT_TRANSVERSE_BORE_PAIR | 横向同轴孔组 | 几何 / 组合 | — | — |
| SHAFT_ROUNDED_RADIAL_SLOT | 径向圆角开口槽 | 几何 / 组合 | — | — |
| SHAFT_RECESSED_RADIAL_WINDOW | 带径向贯通窗口的复合凹槽 | 几何 / 组合 | — | — |
| PISTON_ROD_OPPOSED_WRENCH_FLATS | 双扁扳手位 | 几何 / 组合 | — | — |
| PISTON_ROD_SINGLE_EYE_END | 整体单耳与销通孔 | 几何 / 组合 | — | — |
| PISTON_ROD_CLEVIS_END | 整体叉耳、叉槽与同轴销孔 | 几何 / 组合 | — | — |
| SHAFT_EXTERNAL_CONE | 外圆锥面 | 几何 / 组合 | external-cone.js | — |
| SHAFT_AXIAL_THROUGH_HOLE | 轴向通孔 | 几何 / 组合 | — | — |
| SHAFT_INCLINED_HOLE | 斜孔 | 几何 / 组合 | — | — |
| SHAFT_INTERNAL_ANNULAR_GROOVE | 内环槽 | 几何 / 组合 | annular-bore-step.js | — |
| SHAFT_CENTER_HOLE_CANDIDATE | 中心孔候选 | 几何 / 组合 | center-hole-candidate.js | — |
| SHAFT_KEYWAY_CANDIDATE | 轴向键槽候选 | 几何 / 组合 | flat-slot.js | 1 |
| SHAFT_AXIAL_OPEN_SLOT | 轴向开口槽 | 几何 / 组合 | flat-slot.js | — |
| SHAFT_TRANSVERSE_SLOT | 横向槽 | 几何 / 组合 | — | — |
| SHAFT_RECTANGULAR_POCKET | 矩形型腔 | 几何 / 组合 | — | — |
| SHAFT_CIRCULAR_POCKET | 圆形型腔 | 几何 / 组合 | — | — |
| SHAFT_POLYGONAL_WRENCH_SEAT | 多边形扳手位 | 几何 / 组合 | — | — |
| SHAFT_IRREGULAR_OUTER_PROFILE | 异形外轮廓 | 几何 / 组合 | — | — |
| SHAFT_LOCAL_BOSS | 局部凸台 | 几何 / 组合 | — | — |
| SHAFT_FREEFORM_REGION | 自由曲面区域 | 几何 / 组合 | — | — |
| SHAFT_STEPPED_SHAFT | 阶梯轴 | 几何 / 组合 | — | — |
| SHAFT_HOLLOW_SHAFT | 空心轴 | 几何 / 组合 | — | — |
| SHAFT_KEYED_SHAFT | 带键槽轴 | 几何 / 组合 | keyed-shaft.js | — |
| SHAFT_SHAFT_WITH_FLATS | 带扁位轴 | 几何 / 组合 | shaft-with-flats.js | — |
| SHAFT_INTERSECTING_OIL_PASSAGES_CANDIDATE | 交叉油道轴候选 | 几何 / 组合 | intersecting-oil-passages.js | — |
| SHAFT_THREADED_PISTON_ROD_CANDIDATE | 带螺纹活塞杆候选 | 几何 / 组合 | — | — |
| SHAFT_BALL_END | 球面/球头 | 几何 / 组合 | — | — |
| SHAFT_ECCENTRIC_JOURNAL | 偏心外圆/轴颈 | 几何 / 组合 | eccentric-journal.js | — |
| SHAFT_ROUND_BOTTOM_ANNULAR_GROOVE | 圆弧底环槽 | 几何 / 组合 | — | — |
| SHAFT_OFFSET_TRANSVERSE_HOLE | 偏置横孔 | 几何 / 组合 | — | — |
| SHAFT_COUNTERBORED_HOLE | 平底沉孔/柱形沉孔 | 几何 / 组合 | annular-bore-step.js | — |
| SHAFT_INTERNAL_SHOULDER_OR_FLOOR | 内部台肩/孔底 | 几何 / 组合 | internal-shoulder-or-floor.js | — |
| SHAFT_NON_CIRCULAR_HOLE | 非圆孔 | 几何 / 组合 | — | — |
| SHAFT_HOLE_PATTERN | 孔阵列/孔组 | 几何 / 组合 | hole-pattern.js | — |
| SHAFT_INCLINED_SLOT | 斜向槽 | 几何 / 组合 | — | — |
| SHAFT_THROUGH_POCKET_OR_WINDOW | 贯通型腔/窗口 | 几何 / 组合 | — | — |
| SHAFT_LOCAL_STEPPED_FLAT | 局部台阶平面/阶梯槽 | 几何 / 组合 | — | — |
| SHAFT_LOCAL_INCLINED_FLAT | 非回转局部斜面 | 几何 / 组合 | — | — |
| SHAFT_COMPOUND_SHAFT | 多特征复合轴 | 几何 / 组合 | compound-shaft.js | — |
| SHAFT_METRIC_INTERNAL_THREAD | 公制普通内螺纹（M） | PMI 证据规则 | — | — |
| SHAFT_METRIC_EXTERNAL_THREAD | 公制普通外螺纹（M） | PMI 证据规则 | — | — |
| SHAFT_UNC_INTERNAL_THREAD | 统一制粗牙内螺纹（UNC） | PMI 证据规则 | — | — |
| SHAFT_UNC_EXTERNAL_THREAD | 统一制粗牙外螺纹（UNC） | PMI 证据规则 | — | — |
| SHAFT_UNF_INTERNAL_THREAD | 统一制细牙内螺纹（UNF） | PMI 证据规则 | — | — |
| SHAFT_UNF_EXTERNAL_THREAD | 统一制细牙外螺纹（UNF） | PMI 证据规则 | — | — |
| SHAFT_UNEF_INTERNAL_THREAD | 统一制特细牙内螺纹（UNEF） | PMI 证据规则 | — | — |
| SHAFT_UNEF_EXTERNAL_THREAD | 统一制特细牙外螺纹（UNEF） | PMI 证据规则 | — | — |
| SHAFT_G_INTERNAL_THREAD | 非螺纹密封圆柱管内螺纹（G） | PMI 证据规则 | — | — |
| SHAFT_G_EXTERNAL_THREAD | 非螺纹密封圆柱管外螺纹（G） | PMI 证据规则 | — | — |
| SHAFT_RP_INTERNAL_THREAD | 螺纹密封圆柱管内螺纹（Rp） | PMI 证据规则 | — | — |
| SHAFT_RC_INTERNAL_THREAD | 螺纹密封圆锥管内螺纹（Rc） | PMI 证据规则 | — | — |
| SHAFT_R_EXTERNAL_THREAD | 螺纹密封圆锥管外螺纹（R） | PMI 证据规则 | — | — |
| SHAFT_NPT_INTERNAL_THREAD | 美制圆锥管内螺纹（NPT） | PMI 证据规则 | — | — |
| SHAFT_NPT_EXTERNAL_THREAD | 美制圆锥管外螺纹（NPT） | PMI 证据规则 | — | — |
| SHAFT_NPTF_INTERNAL_THREAD | 美制干密封圆锥管内螺纹（NPTF） | PMI 证据规则 | — | — |
| SHAFT_NPTF_EXTERNAL_THREAD | 美制干密封圆锥管外螺纹（NPTF） | PMI 证据规则 | — | — |
| SHAFT_TRAPEZOIDAL_INTERNAL_THREAD | 公制梯形内螺纹（Tr） | PMI 证据规则 | — | — |
| SHAFT_TRAPEZOIDAL_EXTERNAL_THREAD | 公制梯形外螺纹（Tr） | PMI 证据规则 | — | — |
