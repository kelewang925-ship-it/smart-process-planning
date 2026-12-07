# CATIA 原生解析升级现状审计与 CAD 双引擎融合架构 V2.0 重构方案

> 文档版本：V2.0（待实施）  
> 编制日期：2026-12-07  
> 适用项目：smart-process-planning  
> 实施工具：DeepSeek（具备本地仓库读写、终端与测试能力的开发代理；若当前仅为对话模型，须由开发者执行命令并回传结果）  
> 审计基线：main / b2b55ed7a44c2d06fe34092eb7997bd6136d6261  
> 相关提交：1cb8944dfd83ca8d36bc379d73abd33cfbce66de（CATIA 阶段一至七）、b2b55ed7（动态加工特征、工艺推理、审核治理）  
> 本文是静态代码审计与实施设计，不是新的实机验收报告。除明确标记的仓库事实外，接口能力、目标指标和示例结构均须实施验证。

## 1. 背景、目标与边界

现有系统支持 CATPart、STEP 及既有 CATIA 识别文件夹。CATPart 通过 CATIA V5 COM 提取设计数据并导出 STEP，OCCT 负责几何解析、加工特征识别和显示。项目已有 React + Ant Design + Vite 前端、Java/MySQL 正式业务后端、Node 本地业务适配层、Python CAD 解析器、受控 JavaScript 动态加工特征算法及审核发布机制。

此次升级本应实现：CATIA 原生设计意图 + OCCT 几何事实 + 制造语义共同参与加工特征识别，并将经过审核的制造事实交给工艺路线、工序、工步推理。当前主要完成了原生采集与部分离线原型，尚未形成统一的线上事实链。

本期目标：

1. 修复直接上传 CATPart 的 PMI 查询、审核、归档、重解析和推理断层，确保已读字段不被二次丢弃。
2. 建立单一、可执行、可追溯的解析编排；不是将 native-model.json 挂到结果对象便视为融合。
3. 优先在现有 V5R20 上验证 COM/VBA 原生面引用及测量能力；有证据才认定版本、许可证或接口限制。
4. 建立可靠的面、边、特征及 PMI 关联，区分原生证据、推断候选、已验证与人工确认；绝不以提高覆盖率为由错绑。
5. 复用现有动态算法、审核发布和 manufacturingModel 归档契约，统一 CATPart/STEP/CATIA_FOLDER 的制造事实。
6. 恢复并扩展三维 PMI 联动，支持人工确认、解析助手补缺及结构化技术要求。
7. 形成真实业务端到端测试与多样件真值验收，支持后续 Windows 解析节点及内网部署。

范围限制：本期暂不实现阶段八（毛坯/工序模型/材料去除/工序图），不全面替换 OCCT，不要求先升级 CATIA，不强制部署内网节点，不重新迁移已发布的动态算法，不推翻现有工作流、三库、审核中心。CATProduct 装配另行立项。保留现有已发布算法及历史归档；不覆盖原始 CAD 文件，不未经确认修改已完成任务。

## 2. 审计依据与现状结论

依据：[CATIA升级总报告-P0至阶段七.md](./CATIA升级总报告-P0至阶段七.md) 与上述两个提交。以下是总报告所述 A092-0003 活塞杆 / V5R20 单样件结果，并非本次重新测试：

| 指标 | 报告数值 | 正确理解 |
|---|---:|---|
| 原生 PMI | 40（23 语义、17 非语义） | 读取对象数；不代表 40 条均可用于推理 |
| 原生特征、参数 | 26 Shapes、318 参数 | 设计历史，不等于加工特征 |
| 原生几何引用 | 61 条、5 个不同 label | 特征级字符串，未证明面级引用 |
| 面级唯一候选 | 10/40（25%） | 候选覆盖率，不是面绑定准确率 |
| 尺寸类唯一候选 | 10/17（58.8%） | 仍需真值验证 |
| 213/213 面签名校验 | 213 个通过 | 两份 STEP/OCCT 数据的一致性，不是 CATIA↔OCCT 映射 |
| 未解决事项 | 37 | 30 关联歧义、7 基准项，后者需按公差类型重新分类 |
| 加工特征 | 210 不变 | 只能说明该次对照未改变输出，不证明原生证据生效 |
| smoke/E2E | 多项通过 | 连通性和局部契约测试，不代表制造事实准确、审核归档闭环 |

总体判断：当前属于“STEP + OCCT 主流程 + CATIA 原生采集附加层”。原生语义、几何匹配、提示注入与正式制造归档尚未闭合。阶段一至三基础能力可复用；阶段四至六须重构及补充真实集成；阶段七仅完成既定基础稳定性测试，内网部署及硬恢复等未完成。不得把“模块存在”“CLI 能执行”写成“用户实际上传时已执行”。

## 3. 问题清单、证据、修复与验收

下列链接均固定到审计基线，行号仅适用于该提交。DeepSeek 开工前必须重新核对当前 HEAD；若代码已修复，复核回归而非重复实现。优先级 P0 为正确性/业务阻断，P1 为能力提升，P2 为运维扩展。

### AUD-01（P0）离线融合模块未进入上传主链路

证据：[localCadAnalysis.js#L162-L246](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/frontend/src/api/cad/localCadAnalysis.js#L162-L246)、[handlers.py#L100-L144](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/services/catia-parser/app/handlers.py#L100-L144)、[analyze.py](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/backend/cad-analysis/analyze.py)。

现状：原生服务输出 native-model.json 和 input.step，Node 调用 runPython 完成 OCCT 和加工特征识别后才挂载 result.catiaNative；未见主路径调用完整 matcher/fuse/recognize，也未生成 native-design-hints.json 供该次识别使用。离线融合验收不能代表业务实际调用。STEP OCR/AI 辅助先于原生数据挂载，未统一处理原生缺口。

修复：建立一个明确的解析编排入口，按“采集→几何上下文→映射→语义融合→原生提示→识别→要求关联→校验→审核”执行；让 analyze.py 可分阶段复用同一几何上下文，禁止为了融合而常规执行两次完整识别。每阶段记录输入输出 hash、状态、耗时、错误码及引擎版本。CATPart、STEP、识别文件夹共享后半段。失败分支明确 partial/failed，不得静默跳过必需阶段。

验收：从真实上传触发，检查本作业确实产出映射、融合、提示、识别证据、统一要求及最终归档，而非测试脚本提前生成产物；追踪一条 CATIA PMI 和一个原生特征进入识别与归档。

### AUD-02（P0）213/213 指标误称跨引擎映射，序号对齐不安全

证据：[step_faces.py#L59-L125](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/services/catia-parser/app/fusion/step_faces.py#L59-L125)、[unified_package.py#L76-L155](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/services/catia-parser/app/fusion/unified_package.py#L76-L155)。

现状：step_faces 用 OCP 读取 STEP，另一侧 result.geometry 同样来自 OCCT；build_geometry_mappings 按 index-1 查面，再验证 kind/area；形心漂移超限仍返回 True，缺少坐标变换及多候选判定。并非真正的 CATIA 原生 B-Rep 对应。面顺序改变、同面积不同位置面、多实体或拆分面可能错绑。

修复：OCCT 单一几何注册表作为本作业规范几何 ID 来源；不重复生成另一套以序号为身份的面表。CATIA 原生引用独立命名空间；可读时获取原生拓扑签名；先对齐单位、坐标系及实体归属，再进行候选索引、签名和邻接约束验证。支持 1:1、1:N、N:1，拆分/合并需覆盖率和边界证据，N:M 仅候选或人工确认。缺证据不能验证通过。原 213/213 重命名为 STEP 读取一致性指标，不计入原生映射率。

验收：面顺序打乱、同面积异位置、同径不同段、对称孔、多实体、拆分合并、刚体变换、坐标不明等测试；真实原生引用映射按独立人工真值核对。

### AUD-03（P0）接口限制结论过早

报告将 SPAWorkbench、面引用、粗糙度参数等失败归因 V5R20。当前只能证明已测试调用路径失败，不能证明所有 COM/宏路径均不可用。pycatia 封装、调用对象、SAFEARRAY 参数、授权、文档状态均可导致失败。

修复：阶段 S2 按能力探测矩阵进行裸 COM、VBA/CATScript 与 pycatia 对照；先验证同一已知面可选、可引用、可测量，再验证 FTA 标注能否追溯至这些引用。不预设 API 一定存在；保留 HRESULT/异常、原始返回值、版本、授权、调用对象及样件信息。区分未测试、调用失败、接口不存在、许可证不足、源模型缺失、可用。R32/CAA 只在证据足够后单独评估。报告中 AP203/AP214/AP242 能力亦以当前版本实际导出及实体统计为准，不推断所有 R20 配置均相同。

验收：提交实机探测脚本与能力矩阵；无 CATIA 环境时标记 BLOCKED，不用 mock 冒充实测。

### AUD-04（P0）PMI 候选匹配规则可能错绑

证据：[matcher.py#L27-L252](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/services/catia-parser/app/fusion/matcher.py#L27-L252)、[manufacturing_semantics.py#L322-L357](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/services/catia-parser/app/extractors/manufacturing_semantics.py#L322-L357)。

缺陷：所有非空尺寸优先匹配同数值直径；直径命中则跳过轴向距离；平面距离未验证法向和目标角色；MIN_AREA=5 排除有效微小面；分组仅 kind/radius/轴向位置，未考虑轴线位置、内外面、边界和拓扑；主轴 oblique/unknown 可能触发 KeyError；最多保留 6 候选却无法表示完整列表；唯一候选直接标 resolved/VERIFIED。

修复：先确认 PMI 类型及单位，再选择匹配器。未知尺寸类型并行生成带类型假设的候选，不强行定类。依据原生引用、曲面类型、轴线位置、法向、面边界、拓扑、设计参数、标注锚点、草图关系等分级证据；值相等只为弱证据。任意方向用向量投影及法向关系计算，不能假设全局 XYZ 主轴。小面不得固定阈值排除，按拓扑有效性及模型精度判定。完整候选持久化，界面可分页或显示 top K，并记录总数。仅有弱证据的唯一候选仍为 CANDIDATE。

验收：长度40与直径40同存、0.6 小孔、小倒角、径向孔阵列、偏心轴、任意轴向、无圆柱件、不同位置相同半径、无候选等正反例；零自动错绑目标限于已验收测试集。

### AUD-05（P0）原生语义在 JS 适配层二次丢失

证据：[nativeRecognition.js#L45-L83](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/frontend/src/api/cad/nativeRecognition.js#L45-L83)、[cadRequirements.js#L46-L69](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/frontend/src/api/cad/cadRequirements.js#L46-L69)。

缺陷：upper/lower 固定 null，is_diameter 固定 false，单位固定 mm；有 geometryRefs 即显示“确定”；FTA_Dimension 未明确映射到 dimension；cadRequirements 对 CATIA 公差/基准等仅有简化候选或 null，并把关联面、特征置空。材料牌号被放入 technical_notes，而材料字段仅使用 type。以上导致已提取的上下偏差、标注类型、基准、材质牌号和真实关联状态无法完整进入业务要求。

修复：后端统一语义契约为唯一解释来源，JS 仅展示/兼容适配，不重新猜测语义。采用无损字段映射，保持 0 与 null 区别、上下偏差、名义值、单位、尺寸类型、公差框、基准顺序及修饰符、原始文本、未知原因、材料牌号和证据引用；未知尺寸/单位不默认 mm；没有面级证据不得展示“确定”。对已有旧识别文件夹做独立适配，不破坏旧格式。

验收：原生字段逐项对照，四条已读上下偏差在页面、审核、归档和推理中无损；零值测试；语义/非语义尺寸、角度、基准及粗糙度正反例。

### AUD-06（P0）查询、审核、归档、重解析使用不同数据来源

证据：[localCadAnalysis.js#L319-L322](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/frontend/src/api/cad/localCadAnalysis.js#L319-L322)、[L351-L363](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/frontend/src/api/cad/localCadAnalysis.js#L351-L363)、[L435-L461](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/frontend/src/api/cad/localCadAnalysis.js#L435-L461)、[L542-L550](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/frontend/src/api/cad/localCadAnalysis.js#L542-L550)。

缺陷：GET 用 nativeRecognition 读取 CATPart 原生 PMI；save-result 和制造要求 review 仅识别 CATIA_FOLDER，CATPART 传 null。carry 重解析复制 STEP 而非 native-model，且可能跳过 COM。cadArtifactHashes 未单列原生证据文件，查询又直接读该文件；result hash 不能替代对独立证据文件的校验。由此可能页面有数据、审核找不到要求、归档丢失或重解析变化。

修复：建立统一 loadCadEvidence/loadManufacturingRequirements（名称可按仓库规范调整），查询、审核、快照、归档、重解析、规划输入均调用同一契约。CATPart 兼容期可从已校验 result.catiaNative/原始文件生成同一适配结果，不允许 GET 与 POST 不同口径。登记 native-model、映射、融合、提示、结果、STEP、原件及算法版本的 hash；携带作业时复制并校验整套必要证据，若引擎/模型/坐标改变则重建关联，旧确认只能作为候选迁移。归档冻结证据、审核记录及其版本。历史归档不自动覆盖。

验收：真实上传→查询 40 条→审核其中一条→保存草稿→确认归档→重新打开→规划输入；核对稳定 ID、规范化值和 faceIds。重解析保持同一证据或显式作废旧绑定；篡改证据必须被拒绝或要求重解析。

### AUD-07（P0）两套“统一数据包”形成独立事实来源

证据：[unified_package.py#L318-L440](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/services/catia-parser/app/fusion/unified_package.py#L318-L440)、[manufacturingModel.js](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/frontend/src/api/cad/manufacturingModel.js)、[processPlanningInput.js](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/frontend/src/api/cad/processPlanningInput.js)。

缺陷：Python 包与业务 manufacturingModel 各自定义要求、几何及校验。build_package 接收 match_report 却未直接使用它；如果传入未合并匹配的 semantic，匹配不会自动生效；semantic 缺失时返回空 PMI，未自动从 native 构建或显式标记缺失。现有 planningFacts 只消费符合确认/映射等条件的正式归档要求。

修复：原生/几何/融合包定位为版本化证据和解析中间产物，既有 manufacturingModel 作为唯一正式制造事实模型，扩展来源、关联、冲突、完整性及证据引用；不新增第三套并行权威模型。融合阶段明确要求 semantic 与 match 的输入契约，验证依赖及 hash，一次性构建。通过统一转换进入既有审核/归档，confirmed 事实进入推理，未确认项以缺口与阻断原因进入工作流，绝不把缺失转化为默认工艺参数。

验收：同一 PMI 从 nativeId 到 requirementId 到归档版本、planningInput ID 可追踪；缺少中间产物必须明确失败/部分完成；确认前后规划输入差异可解释。

### AUD-08（P0）制造语义和交叉校验规则不严谨

证据：[manufacturing_semantics.py](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/services/catia-parser/app/extractors/manufacturing_semantics.py)、[unified_package.py#L228-L315](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/services/catia-parser/app/fusion/unified_package.py#L228-L315)。

缺陷：非语义尺寸固定 LINEAR_DIMENSION/mm；粗糙度 subtype=RA 与 parameter=UNSPECIFIED 冲突；所有 GD&T 缺基准均判 MISSING_DATUM；直径比对不校验尺寸类型；覆盖数量对照被视为互补而非逐条证据；noCandidate 等遗漏；同一数值用于候选筛选后再用于验证，属于循环证据。

修复：尺寸分类和单位有来源才填写；角度、半径、直径、线性、距离、理论正确尺寸及极限/偏差表示独立处理。粗糙度未知参数保留 UNKNOWN；不可默认 Ra。建立按标准及版本、企业/场景配置的 GD&T 适用性矩阵（形状公差通常不需要基准；方向、位置、跳动按具体类型及标注规则验证；轮廓、位置等可能存在不同形式），由工艺人员审核。基准区分不适用、未读到、明确未标、存在但无法解析、已确认。禁止自动从参考框架继承未知基准。公差上下限转换须明确原始字段含义，不将绝对极限当偏差。逐条按标注身份、类型、目标几何和来源核验，未比对不等于无冲突。AI/OCR 仅提出候选。

验收：平面度/圆度/圆柱度不因无基准被错误拦截；需要基准却缺失时阻断；角度/直径/长度单位正确；粗糙度未知不冒充 Ra；不完整与冲突均保留，7 项旧基准问题重新分类。

### AUD-09（P1，接口注入为 P0）原生提示未真正参与加工特征识别

证据：[analyze.py](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/backend/cad-analysis/analyze.py)、services/catia-parser/app/recognition/native_hints.py、backend/cad-analysis/feature_engine.py、recognition-worker/worker.mjs。

现状：ctx.nativeHints() 存在，但必须有合法的 native-design-hints.json，上传主链路未见生成；报告的 26 提示多数为 CATEGORY_ONLY。仅暴露 API 不能证明算法使用原生数据；最新动态治理已引入 cutover、legacy 退役、依赖及 runtimeId 门禁，不得破坏。

修复：在识别前生成绑定到同一几何注册表的提示包，按原生特征身份、几何候选、参数和 PMI 证据组织；原生信息仅作候选/验证，不直接代替加工特征。选择外圆、孔、环槽、键槽等已发布/试运行算法逐个验证收益，复用治理、shadow、迁移验收与回滚流程；不可直接修改已发布算法内容，必须新版本提交审核。新 API 版本与容器 runtime 配套；旧计划无原生输入时行为及历史快照兼容。错误 bundle 显式诊断，不静默宣称完整。

验收：至少选取一类原生信息能消除歧义的案例，记录算法真正读取提示、命中证据及前后差异；对仅 STEP 样件、误导性原生名称、原生信息缺失、旧 runtime 回归；不以特征数量增加为目标。

### AUD-10（P1）三维 PMI 与制造要求联动不足

证据：总报告上传追加章节、CatiaAnnotations.jsx、CadAnalysisPage.jsx；报告默认 COM 导出的 STEP 无标注实体，原生列表不等于三维标注。原生显示位置、引线/视图能否读取尚待实机验证。

修复：显示三种来源：原始 STEP 图形 PMI、可读取的 CATIA 原始表现、系统重建标注。若原生位置不可读，基于已确认几何生成明确标为“系统重建”的标注，不伪装原图；未绑定时只显示候选高亮/列表。点击 PMI→几何→加工特征双向联动，多面/基准角色可区分；支持人工选面、面组、类型/单位/公差/基准修改与确认，保留原始值和变更理由。解析助手只能提出候选，不绕过权限及人工审核。

验收：真实上传后选择 PMI 与特征能高亮对应几何；候选与确认样式不同；无位置时可重建或显示缺口；旧 STEP 图形展示不回归。

### AUD-11（P0）部分成功、降级与超时契约不一致

证据：[handlers.py#L39-L61](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/services/catia-parser/app/handlers.py#L39-L61)、[nativeCatiaClient.js#L14-L40](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/frontend/src/api/cad/nativeCatiaClient.js#L14-L40)、localCadAnalysis.js。

缺陷：STEP 导出失败时服务保留 native-model 并返回 stepExported=false，但客户端成功后无条件 copy input.step 导致全失败；原生服务有配置但不可用时不走外部转换器分支；轮询总时限不等于每次 fetch 超时，未明确取消；本地绝对路径、共享 outDir 与 HTTP 产物下载契约尚未统一。配置存在不等于引擎可用。

修复：区分 NATIVE_ONLY、GEOMETRY_ONLY、FUSED、FAILED 及诊断原因；原生成功无 STEP 允许保存原生证据、标部分完成但禁止几何依赖工作流。只有具备另一个实际可用转换器或经过来源校验的现有 STEP 才能降级为几何模式，不声称无 CATIA 时仍可直接转换 CATPart。有限请求超时、总时限、取消/迟到结果处理、重试幂等。部署阶段采用上传/对象存储/白名单共享目录 + 鉴权，不向任意客户端暴露任意本地文件路径和目录。

验收：原生成功导出失败、原生失败转换器可用/不可用、请求挂起、队列满、超时后晚到结果、重试、取消、路径越界等测试；部分结果不能自动归档为完整。

### AUD-12（P0）验收目标偏离实际制造正确性

证据：[smoke_upload_e2e.mjs](https://github.com/kelewang925-ship-it/smart-process-planning/blob/b2b55ed7a44c2d06fe34092eb7997bd6136d6261/services/catia-parser/tests/smoke_upload_e2e.mjs)：主要验证文件存在、条数、页面契约、模型输出，未验证审核归档及规划输入。总报告的单样件结果不足以证明通用正确性。

修复：保留 smoke 测试，将真实业务链路、语义真值、面绑定真值、负例、故障注入、旧功能回归作为独立门禁。每条记录应含测试命令、实际结果、样件 hash、版本、失败原因，不能用测试数量替代业务质量。已有失败须记录基线、不得修改断言掩盖缺陷。

### AUD-13（P2）正式环境运行边界及职责未闭合

报告阶段七按用户要求不部署；本地 Node/Vite 路径已打通不能代替 Java/MySQL 正式后端。最新动态识别正式网关与本地实现的差异需要重新核对，不把未经检查的正式路径说成已完成。服务仍存在阻塞 COM 无法安全硬中断、重启恢复及权限/节点管理缺口。

修复：在 S0 明确本地/正式模式路由与契约，优先让本地正确闭环，同时将生产适配作为独立验收项。Windows 独立 CAD 账户及受支持交互会话、STA 单 worker、独立进程看门狗仅终止自有实例、许可证/部署支持性验证、队列持久化、幂等、鉴权、访问隔离与审计。原始件 hash 变化须阻断并报告，不只日志。部署未经授权不执行，不强行关闭用户正在使用的 CATIA。

## 4. V2.0 目标架构及模块职责

```mermaid
flowchart TD
  A[CATPart 上传] --> B[CATIA 原生采集与 STEP 导出]
  S[STEP 上传] --> C[OCCT 几何采集]
  F[已有 CATIA 识别文件夹] --> D[旧包适配与证据校验]
  B --> C
  B --> E[统一 CAD 证据层]
  D --> E
  C --> E
  E --> G[规范几何注册与跨引擎映射]
  G --> H[PMI 语义标准化与多源融合]
  H --> I[统一识别上下文与原生提示]
  I --> J[现有可配置加工特征识别]
  J --> K[制造要求关联与完整性校验]
  K --> L[解析助手与工艺员审核]
  L --> M[唯一业务 manufacturingModel 归档]
  M --> N[工艺路线与工序工步推理]
```

CATIA 服务只负责 CAD 专有采集、原生引用、导出和能力矩阵；OCCT 负责最终实体拓扑、尺寸计算、网格和 STEP PMI。业务编排不绑定在浏览器；当前 frontend/src/api/cad 中的 Node 本地 API 可作为第一阶段适配，正式 Java 服务使用同一契约。融合服务不改变 CAD 原文件；规则、OCR、AI 输出均为带来源的候选；识别引擎处理制造特征而不是设计历史；审核与归档负责权威事实及权限。

建议将现有 analyze.py 按逻辑拆分为 import/extract_geometry → build_context → recognize → mesh/validate 等可调用阶段（具体函数名服从现有结构），使用同一次拓扑遍历或有 hash 约束的几何快照。不要重复实现 OCCT 引擎。统一编排可以调用现有 Python 函数/CLI，但只允许有一个业务入口；不能在多个 JS 文件各写一套融合逻辑。CLI 保留为诊断/复现工具。

## 5. 数据契约与状态设计

### 5.1 证据层与归档层

作业中间产物（名称建议，先核对已有契约，避免重复）：

| 产物 | 内容/用途 |
|---|---|
| source.CATPart / input.step | 原件及实际使用的派生 STEP，独立 hash |
| native-model.json | 原生完整采集与能力限制 |
| geometry-context.json 或现有等价结构 | 唯一规范面/边/实体/邻接注册表 |
| geometry-mappings.json | 原生引用与规范几何映射及证据 |
| semantic-model.json | 无损 PMI 语义及来源、候选 |
| native-design-hints.json | 同一规范几何注册表上的原生提示 |
| result.json / model.glb | 加工特征、显示网格及统一要求视图 |
| unified-manufacturing-package.json | 可选融合证据包，不是独立业务权威 |
| job.json / evidence-manifest.json | 版本、依赖 hash、状态、诊断、阶段耗时 |
| manufacturingModel | 既有正式业务归档，唯一推理事实来源 |

原件 hash、STEP hash、解析器版本、坐标系/单位、算法快照及 runtimeId 一起确定证据版本。规范 geometryId 为作业内身份，跨作业映射需重新验证；不得认为相同序号天然同面。标注使用来源作用域内稳定 nativeId 或可追溯的组合键，业务 requirementId 不依赖列表排序；变更版本显式记录。证据文件原样保留，派生字段与人工修订不得覆盖原始数据。

### 5.2 关联与语义独立状态

不要用单一 confidence 或“已解析”覆盖所有状态。至少区分：

- acquisitionStatus：AVAILABLE / PARTIAL / UNAVAILABLE / NOT_TESTED。
- semanticStatus：COMPLETE / PARTIAL / UNKNOWN / CONFLICT。
- mappingStatus：EXACT（原生拓扑直接证明）/ VERIFIED（独立证据验证）/ HIGH_CONFIDENCE（尚未确认）/ CANDIDATE / AMBIGUOUS / UNRESOLVED / CONFLICT / MANUALLY_CONFIRMED / NOT_APPLICABLE。
- confirmationStatus：PENDING / CONFIRMED / REJECTED（保留既有业务状态映射）。
- job readiness：DRAFT / NEEDS_REVIEW / READY_FOR_CANDIDATE_PLANNING / BLOCKED（与既有 validator/readiness 对接）。

映射状态与审核状态不可混用。类型、单位、几何关联、关键技术要求的缺失会影响工艺推理时，产生显式 blocking issue；不需要几何目标的全局要求、确实不适用的基准不能被错误拦截。对规划阶段可接受的非关键缺口按企业/场景规则确认，不虚构数值。

### 5.3 制造要求示例（设计示例，不是原生返回）

```json
{
  "id": "REQ-example-001",
  "kind": "dimensional_size",
  "scope": "feature",
  "normalizedValue": {
    "dimensionType": "diameter",
    "nominalValue": 30,
    "unit": "mm",
    "upperDeviation": 0.021,
    "lowerDeviation": 0
  },
  "sourceEvidence": [
    {
      "engine": "CATIA_COM",
      "nativeId": "annotation-example",
      "artifactRef": "native-model.json",
      "artifactSha256": "<actual sha256>",
      "method": "NATIVE_SEMANTIC"
    }
  ],
  "semanticStatus": "COMPLETE",
  "mapping": {
    "status": "CANDIDATE",
    "confirmedFaceIds": [],
    "candidateGroups": [
      {"faceIds": ["S001-F000023"], "evidence": ["nominal_size_match"]}
    ]
  },
  "confirmationStatus": "PENDING",
  "issues": []
}
```

实际字段以现有 manufacturingModel schema 扩展和兼容映射为准；不直接照搬示例导致两套 schema。上偏差、下偏差为来源明确的偏差值；绝对上/下限独立表达。将 raw 字段、单位及失败原因引用到证据，不能删除现有确认机制。

### 5.4 多源融合规则

同一个要求可有多个来源。CATIA 原生结构化语义通常优先于 OCR 推断，但仅在对应字段确实读取成功、来源可信且与目标匹配时；STEP 语义可补充或交叉验证；原始图形、规则、OCR、AI 及人工证据分别标注。逐条去重基于可靠标注身份或语义+目标+证据匹配，而不是名称或数量。字段缺失可以从另一可靠来源补充，冲突保留双方值及原因并要求审核。材料牌号、热处理范围（如 HRC35~44）、表面处理、检验和一般公差作为独立全局要求，未经验证的自然语言解析仅候选。

## 6. CATIA 实机能力验证方案

先在现有 Windows + V5R20、已授权 CATIA 环境执行，使用工作副本，不保存原件。探测范围：

| 验证项 | 路径/候选接口 | 输出 |
|---|---|---|
| 会话与版本 | CATIA.Application / Document / Part | 实际版本、许可证/工作台信息（可读范围） |
| 原生最终实体拓扑 | Selection.Search / Item2 / SelectedElement.Reference | 面、边引用样本及可重复性 |
| B-Rep 引用 | CreateReferenceFromBRepName 等当前版本接口 | 已知选择能否重新定位，保存原生 label |
| 测量 | 文档/工作台入口、SPAWorkbench、GetMeasurable | 面积、轴线、半径、位置等实际可读取值 |
| FTA 语义 | AnnotationSets / Annotation / tolerance_zone / dimension_limit | 类型、值、修饰符、公差框及来源 |
| FTA 关联 | UserSurfaces / GetSurfaces / 当前版本可用引用接口 | 从标注到原生面或特征的真实粒度 |
| 表现层 | 可访问标注视图、锚点、引线/位置、导出配置 | 原始显示能力/限制 |
| STEP 导出 | 各实际可用协议及设置 | 文件 hash、实体类别、PMI 数量与几何一致性 |

每项对比 pycatia、裸 COM（pywin32 或等价方式）、CATIA 内部 VBA/CATScript（适用时）。对不确定方法先查当前安装版本类型库/帮助或对象能力，不按新版本文档盲写。不得把宏失败等同 API 不存在。只在源模型确实存在对应标注的前提下判断可读性。用至少一个明确手动选中的几何面作为测量与引用真值，再测试标注关联。记录实际调用对象、参数、返回、异常/HRESULT、授权状态及结论。若仅能到设计特征级，则保留该证据，使用候选面和人工确认，不将猜测提升为原生映射。

## 7. 分阶段实施计划与门禁

阶段依赖：S0→S1→S2→S3→S4→S5→S6→S7。S2 能力不足不阻断后续安全候选方案，但必须有实测证据或明确 BLOCKED；S3 未达到可信映射条件时只允许候选/人工确认。每阶段独立提交、可回滚、报告验收，不跳过上一阶段关键门禁。S1 先止血，S3/S4 再逐步接入完整编排，避免直接把有缺陷的离线 matcher 全量上线。

### S0 — 基线审计与测试准备

范围：全部 AUD 项。读取仓库当前 HEAD、项目说明、AGENTS.md（若存在，查适用目录）、依赖、已有报告、测试与本地/正式路由；核对本次基线差异。确认实际运行模式、CATIA 版本/许可证、Python venv、Node/Docker 版本。记录已有测试失败、业务操作截图/日志与可复现命令；建立追踪矩阵和样件目录（敏感 CAD 不提交，使用合法脱敏件与 hash）。不自动升级依赖。

交付：重构执行台账、基线结果、数据链路图、风险清单、首阶段测试。门禁：可复现至少 AUD-01/05/06 等静态发现或证明已修复；环境不可用明确记录。保留当前工作区用户改动。

### S1 — 业务止血与无损保留（P0）

范围：AUD-05/06/11/07（兼容层）。统一证据加载器，修复 CATPART 审核/保存/快照/重解析，补齐证据 hash、原生字段映射和材料牌号，修复 STEP 导出失败、部分结果、错误码和降级策略；不在此阶段自动应用不可信面绑定。对旧归档仅提供兼容读取或生成新草稿。补齐查询/审核/保存/重解析/规划输入测试。

交付：现有页面能正确展示原生值，审核/归档真实使用同一来源，原生字段不丢失。门禁：原生 PMI 数量与字段清单逐条一致，模拟和真实样件链路可核验，证据改动可检测，旧 STEP 和 CATIA_FOLDER 无回归。

### S2 — 原生能力重新探测（P0）

范围：AUD-03，支撑 AUD-02/04/10。按第 6 章编写可复用探针，分别测试选面、引用、测量、FTA 语义和关联、表现层及导出。记录失败分类。根据证据决定当前 R20 可实现的映射等级和是否值得另行评估 R32/CAA。

交付：脚本、实测能力矩阵、样件真值记录、降级说明。门禁：明确能/不能/尚未测，禁止把假数据当作原生面签名；如果实际无 CATIA，则该项 BLOCKED，不宣称完成。

### S3 — 规范几何注册、跨引擎映射与语义规则重构（P0）

范围：AUD-02/04/08。统一几何 ID，解除按序号强绑，按原生可用能力建立证据；采用任意坐标系的匹配与类型驱动候选规则。修复粗糙度、尺寸分类、GD&T 基准、缺失诊断、候选截断及循环验证。用真实/合成真值测试，错误自动绑定为零是测试门禁而非真实世界保证。

交付：几何注册及映射模块、标准 PMI 语义模型、规则测试、旧指标纠正。门禁：乱序、对称/重复面、长度与直径同值、小面、斜轴、缺失与冲突、无基准形状公差全部通过；弱候选不得 VERIFIED。

### S4 — 业务融合编排与单一事实链（P0）

范围：AUD-01/07/09（提示接入）、AUD-11。将采集、几何、映射、语义、提示、识别和校验串入实际上传路径；复用同一几何上下文；统一 CATPart/STEP/旧包的语义与证据契约。把融合产物接到现有 manufacturingModel 归档及 processPlanningInput，不另立权威模型。使重解析、恢复和部分结果有明确分支。

交付：真实上传作业的完整 trace、manifest、结果、归档；本地/正式模式适配差异清单。门禁：不是 CLI 手工预生成，上传 E2E 必须验证原生提示在识别前存在、融合输入输出 hash 一致、确认后规划事实可追溯；未确认关键项阻断；原生不可用时明确降级。

### S5 — 加工特征融合识别与治理（P1）

范围：AUD-09。利用已接入的统一上下文，选择环槽、孔、外圆、键槽等按现有治理流程试运行。保留旧 Python 算法、动态 JS shadow/cutover/依赖/runtimeId 门禁，按算法版本审核发布，不擅自发布。识别输出记录是否读取原生提示、支持面、来源与算法版本。

交付：融合算法试验、正反例、差异及性能报告、待审核新版本。门禁：至少一个真值案例证实原生信息有效；旧 STEP 结果、依赖顺序、面归属、已发布计划 hash 回归，容器 API 版本匹配；不要求无收益场景强制改变结果。

### S6 — 三维 PMI、人工校验与工艺推理闭环（P1）

范围：AUD-10/07/08。完善原生/重建标注展示、候选高亮、选择几何面与加工特征、人工确认与更正、来源证据面板；解析助手辅助不确定项；权限/历史追踪。将材质牌号、热处理、表面处理、检验、一般公差等结构化并审核。测试路线生成、工序/工步推理读取 confirmed facts 及关键缺失阻断。

交付：三维联动、审核入口、确认归档、规划事实追溯示例。门禁：不能凭页面显示数量通过；必须操作真实审核归档，工艺推理使用可追踪的尺寸公差、粗糙度、材料与基准事实，未确认候选不作为确定加工依据。

### S7 — 回归、运行管理与内网部署准备（P2）

范围：AUD-12/13。完整多样件验收，补解析引擎管理、能力检测、队列状态和诊断；独立解析节点及正式 Java/MySQL 对接设计与测试。若用户仍要求不部署，则仅完成设计/本地验证，真实部署标 NOT_STARTED；不因测试完成将其标为完成。完善异常恢复、独立自有进程监控、文件权限、路径隔离、鉴权和许可证核验。

交付：回归报告、运维手册、正式模式验证报告或限制、最终能力矩阵与遗留问题。门禁：第 8 章全部适用验收通过，未实测项独立列出；阶段八须经用户确认后另立项。

## 8. 验收标准与测试矩阵

### 8.1 核心指标

| 指标 | 计算口径/验收目标 |
|---|---|
| 标注读取覆盖率 | 已读原始标注 / 真值标注总数，按类型和来源分组；说明原本非语义项 |
| 已读字段保留率 | 下游可追溯且无损字段 / 原生已成功提取字段；目标 100% |
| 语义完整率 | 具有适用的必需语义字段的要求 / 适用要求；未知单列 |
| 原生引用可读率 | 有真实原生引用的适用标注 / 适用标注；不混入 OCCT 对齐 |
| 候选覆盖率 | 真值目标包含于候选集合的适用标注 / 适用标注 |
| 自动绑定覆盖率 | 已自动确认且满足证据门禁的适用标注 / 适用标注 |
| 自动绑定准确率 | 正确自动绑定 / 全部自动绑定，按人工真值；目标测试集无错绑 |
| 人工确认后完整率 | 正确已确认的适用关联 / 适用关联；未完成项明确记录 |
| 归档一致性 | 页面、审核、快照、归档同一版本的稳定 ID/字段/证据一致；目标 100% |
| 重解析证据保留 | 同一输入版本的原生证据保留且可复核；目标 100%，失效映射显式作废 |
| 工艺推理消费率 | 符合门禁的已确认制造要求进入规划输入的比例；目标 100%，记录不适用项 |
| 性能/稳定性 | 实测耗时、内存、队列、超时恢复与前版对比；不预设未经测量的秒数 |

不可将候选唯一率当准确率、同源数值匹配当独立校验、“0 冲突”当数据完整；空分母记 N/A，不报 100%。按样件分别报告，汇总时标明样本数与分母。目标是高可信、可追踪，并非所有 CAD 版本均可自动识别 100% PMI。

### 8.2 样件与场景

首期建议 5–10 个独立结构样件，优先现有 A092-0003、不同轴段、环槽、径向孔、键槽、偏心/非回转体、斜轴及多实体/小面反例；实际样件数量不足则记录覆盖缺口。P01/P02/P05/P06 等现有 STEP 可用于回归，不宣称为 CATIA 原生真值。至少包含有语义、非语义、无 PMI、无原生接口、STEP 图形标注、单位/坐标变换、重复/冲突标注。工艺员依据 CATIA 原始模型/图纸逐条记录真值标注 ID、目标面组、类型、值/单位、适用基准、原始证据。

### 8.3 测试层级

- 单测：语义/单位/零值/公差/基准规则、映射签名、候选与状态。
- 契约测试：Python→Node/Java→页面→审核→归档 JSON schema、版本和 hash。
- 算法回归：现有 feature_engine、shadow、migration acceptance、published recognition、worker runtime 及现有样件。
- 实机集成：Windows CATIA COM 实读、导出、工作副本保护、失败与恢复。
- 真实 E2E：上传→融合→显示→审核→保存→重解析→归档→工艺路线/工序输入。
- 安全/故障：原始件变化、伪造产物、路径越权、权限不足、重复任务、断线、超时、旧版本/缺字段。
- 正式模式：Java/MySQL 接口实际运行验证；本地 Node 模式通过不能替代它。

## 9. 实施约束、回滚和交付

保留既有业务工作流、三库、资源台账、可配置识别治理、审核权限和已确认任务不可改规则。仅在需要时增加数据库迁移和 API 版本；可兼容读取旧数据，新增写入采用新契约，不静默迁移已确认档案。对既有 STEP 能力进行基线对照。不得自动升级 CATIA、依赖或更换生产数据库；不得未经授权重启用户 CATIA、部署正式环境、直接发布动态算法、清除用户本地修改或上传厂内原始模型/日志中的敏感信息。

建议从当前 HEAD 创建重构分支（如 refactor/cad-dual-engine-v2），每阶段小提交；是否推送与合并由用户决定。配置切换仅用于回退解析模式，不能让不完整数据冒充完整。每阶段保存实现清单、测试命令和实际输出、未解决问题、兼容性、回滚步骤、下一阶段依赖；如果实机/工具/权限缺失，明确 BLOCKED，允许执行不依赖该条件的单测，但不得宣称实测通过。测试失败不能通过删断言、硬编码 A092-0003 数值、伪造日志或增加默认值解决。

建议维护 docs/technical/CAD双引擎V2重构执行台账.md（可由实施者建立），每条 AUD 对应阶段、责任模块、改动文件、验收项、状态（NOT_STARTED / IN_PROGRESS / BLOCKED / PARTIAL / VERIFIED）、实际证据、剩余风险。总报告保留历史事实，另附 V2 审计纠正，不覆盖历史数字。

## 10. DeepSeek 执行指令（可直接复制）

你是本项目的资深 CAD/CAM 系统架构师与全栈开发工程师。项目 smart-process-planning。阅读本文全篇及原总报告，使用当前仓库真实代码完成重构。你的任务不是重新设计一套演示系统，而是将现有 CATIA COM 与 OCCT 双引擎真正接入制造事实主链路。

1. 先读取当前分支、HEAD、工作区状态、项目说明、适用的 AGENTS.md（如存在）、现有测试、CATIA 阶段报告和动态识别治理方案，核对本文 AUD-01～AUD-13。若现代码已变化，记录差异并调整实施计划，不盲套行号。
2. 按 S0～S7 顺序实施。首次只执行 S0 和 S1：先形成基线、定位根因、增加能复现问题的测试，再修复直接 CATPart 的查询、审核、归档、重解析、证据 hash、原生语义无损保留和部分结果契约。不要先开发引擎管理页、阶段八或直接升级 CATIA。
3. 不只是给方案或伪代码：若你拥有本地工具，就实际读取、修改、运行测试并提供真实证据；没有工具或 CATIA 环境时，明确说明阻塞、给出可运行脚本与人工执行命令，禁止声称已修改或测试通过。
4. 每阶段按“现状→根因→设计→文件改动→测试→真实结果→遗留问题→回滚”输出执行报告和台账。S1 验收后停下等待我确认再进入 S2；以后每阶段同样设置确认门禁。不能为了追求进度跳过实机验证或将离线 CLI 原型当成业务完成。
5. 不推翻现有 OCCT、动态 JS 算法治理、现有审核权限、归档和推理结构；保留历史任务与原始文件。禁止虚构 CATIA COM 接口能力、将唯一候选直接标 VERIFIED、硬编码样件、删除失败断言、吞掉异常或默认补齐制造语义。所有未知、候选、冲突需显式保留。
6. 以唯一 manufacturingModel 作为业务事实来源，融合包为上游证据；最终真实上传必须完成采集→几何注册→映射→语义融合→识别→审核→归档→工艺推理。阶段 S1 的临时兼容修复不能变成永久的第二套语义模型。
7. 采用小步可回滚改动，保留用户已有修改；未获授权不得直接推送/合并 main、部署内网或发布动态算法。厂内模型、凭据、私有日志不发送外部服务。

现在开始执行 S0 基线审计与 S1 业务止血。先给出对当前代码的可复现审查结果，再实际实施 S1，完成后提交阶段报告，标明所有未验证项并停止，不进入 S2。

---

**最终目标：正确读取、完整保留、准确关联、统一审核、可靠归档、真正参与工艺推理。** 任何数量、图形、测试通过率或接口存在性都不能代替这一业务闭环。
