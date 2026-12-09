# 基于 Quiddity 的加工特征交叉验证与 AP242 重建技术方案
> CAD-EXT-06 | V1.0 | 2026-12-09 | 待独立 POC，禁止直接替换现有识别引擎
> 当前 CATIA V5R20 无 AP242 导出选项，默认 COM STEP 导出样件为 AP203 且无 PMI；不把 AP242 作为工艺推理前置条件。

## 1. 背景与选型判断
Quiddity：https://github.com/pzfreo/quiddity，仓库采用 Apache-2.0，Rust B-Rep 读取/识别内核，Python 3.11+ wheel、CLI、Rust API，项目报告支持 Linux x86_64/aarch64 等。公开功能涵盖孔、槽、环槽、台阶、型腔、圆角、倒角、车削轮廓、版本对应及 AP242 语义 PMI 读写；输出有 source_sha256、版本化 records/face_accounting、特征参数与证据状态。其 B-Rep 识别不依赖 AP242 PMI、不依赖 OCCT，因此旧协议 STEP 有机会独立识别；具体 AP203/AP203 ed2/AP214 厂内文件兼容性必须先实测，不因 README 支持 STEP 就认为全部文件可用。
上游 haecceity 是几何读取/查询/测量与 PMI 读写，不是参数化实体建模内核。当前 OCCT/OCP 仍为规范几何和工序模型计算核心；Quiddity 是独立影子引擎，不替代 COM 的 CATPart 原生 FTA/设计历史，不替代加工特征库已有 90 多种及已发布 JS/Python 算法。
官方资料：README、docs/cli.md、schema/、docs/、CHANGELOG.md、Releases https://github.com/pzfreo/quiddity/releases。实际版本固定后读对应 tag 源码、许可证/NOTICE、known defects、trust contract；不得把上游 evidence_status=verified 等同本系统已审核制造事实。此处未执行本机安装或零件测试。

## 2. 两条独立实施路线
Q1（优先）：Linux Quiddity 影子识别 → 几何身份对齐 → 特征语义映射 → 差异报告 → 工艺员审核/特征智能体生成算法建议 → 走现有发布审核流程。
Q2（后续可选）：经审核 ManufacturingModel → AP242 几何基底 → 精确目标映射 → PMI 交换 JSON → AP242 写入及读回验证 → 独立验证与人工审核 → 导出衍生文件。Q2 失败不能影响工艺任务、不能覆盖原文件，不要求 CATIA R20 导出或读取 AP242。
S4.0 先复审 S0～S3（CAD-EXT-05）；S4 核心融合验收前，仅隔离 POC。S5 可引入 Q1 建议，不提前发布算法。Q2 独立里程碑，不用 AP242 重建绕开已有审核门禁。

## 3. Q1：适配器与输入输出
建议 services/quiddity-adapter/（或现有计算 worker 扩展），独立 Python/CLI 环境、版本锁、wheelhouse、SBOM、LICENSE/NOTICE；进程隔离、资源上限、超时、JSON schema 校验，不传 shell 拼接参数。先以锁定版本 --help 核实命令，以下来自上游 README 的 POC 示例：
```bash
quiddity part.step
quiddity correspond old.step new.step
quiddity pmi read part.step
```
实际 CLI 输出 stdout JSON、stderr 错误、退出码与耗时留档；输入只允许已授权 artifact，不接受任意本地路径/URL。校验 source_sha256 与实际 STEP 文件；支持 AP203/AP203 ed2/AP214/AP242 的测试矩阵；非法、非流形、过大文件、unsupported/拒识、进程崩溃均保留具体原因。压缩 STEP 需限制解压，校验真实文件。
```json
{
  "schemaVersion":"external-feature-evidence/v1",
  "engine":{"name":"QUIddITY","version":"<locked>","schema":"<actual>"},
  "sourceStepSha256":"<64hex>","jobId":"JOB-1","scopeKey":"<scope>",
  "records":[{
    "externalFeatureId":"holes/0","family":"holes",
    "externalFaceRefs":[6,8],"parameters":{"diameter":8,"depth":14,"bottom":"through"},
    "engineEvidenceStatus":"verified","geometryMappingStatus":"CANDIDATE",
    "confirmedGeometryIds":[],"candidateGeometryIds":[],
    "businessConfirmationStatus":"PENDING"
  }],
  "faceAccounting":[],"issues":[]
}
```
示例不是实际运行结果，engine name 实施统一为 QUIDDITY，保留上游真实大小写与 schema；不假设 faces 数字等于 STEP entity 编号或 OCCT 枚举序号。确认 schema 的索引含义、单位、坐标系及 part/assembly scope。
## 4. 外部几何身份对齐
1. 从同一 STEP 的真实文件 hash、实体作用域开始。查上游 face accounting/schema、内核查询 API，获得外部 B-Rep 面签名或稳定 STEP entity 映射证据；若无可用 API，不能按数组顺序对齐，先仅做零件级/参数对照。
2. 使用 S3/S4 已安全修复的规范 geometry-context，独立对齐 externalFaceRef↔geometryId；核对曲面种类、面积/周长、形心、轴线、半径、边界及邻接；处理内核修复造成拆分/合并，矛盾否决，多个等价候选保持未决。
3. 仅已验证目标面可参与可靠面集合比较；不确定候选不进入制造事实。外部特征 ID 是引擎局部 ID，不能替换现有 featureId 或加工特征编码。
4. 保留 sourceStepSha256、registryDigest、mappingVersion 与引用证据；跨版本 correspondence 是候选，不自动继承审核；零件或版次不同必须重新校验 scope。

## 5. 特征分类与差异治理
| 外部 family | 本系统候选分类方向 | 注意 |
|---|---|---|
| holes / countersinks / hole_patterns | 轴向/径向孔、通盲孔、阶梯孔、沉孔、孔阵列 | 轴向由主轴及实际坐标系判断，不凭名称 |
| grooves / annular_grooves / face_grooves | 环槽、端面槽等 | 区分槽底/槽壁、轴向宽度、半径及加工归属 |
| slots / pockets / channels | 铣槽、型腔、开放槽 | 非回转体复杂交互与底面 |
| turned_bodies / turned_steps | 轴类外圆、台阶、回转轮廓 | 可能只表示几何，不等于加工方法 |
| fillets / blends / chamfers | 圆角、过渡面、倒角 | 不覆盖已有归属规则，关注小面和重复计数 |
映射表由特征库实际编码、参数定义、规则版本确定；上述 family 只是示例，需要核对锁定版本真实支持项。建立配置化 family→featureType 候选映射（可一对多、UNMAPPED），记录参数单位、解释、映射依据和版本。
差异分类 AGREEMENT / EXISTING_ONLY / EXTERNAL_ONLY / PARAMETER_CONFLICT / OWNERSHIP_CONFLICT / UNMAPPED / ENGINE_REFUSAL / NOT_COMPARABLE；按确认的规范面覆盖、几何参数、类型语义与作用域比较，不只比数量。重叠/拆分/嵌套特征需支持关系，参数容差按企业规则配置；双方同意不是制造真值。差异进入加工特征助手与审核中心，候选算法可由智能体结合几何证据生成，必须走现有 shadow/trial/review/publish 生命周期。禁止直接覆盖已发布 JS/Python 代码、批量自动新增知识或直接下发工艺。
版本对比 correspond 的 carried/adapted/orphaned/ambiguous（以实际 schema 为准）可用于复解析差异建议，禁止凭外部对应自动迁移已确认 PMI。

## 6. Q1 POC 计划与指标
- Q1.0：锁定版本、核查 Apache-2.0 与依赖许可、Linux wheel/CLI 离线安装、运行公开样例；记录真实 schema/API，不假造接口。
- Q1.1：厂内批准的 AP203/AP203 ed2/AP214 输入，A092-0003 与数百轴类 STEP 中分层抽样（初始建议 10～30 个，按实际授权/样本质量），含无 PMI、图形 PMI、斜轴、偏心、孔槽、倒角、复杂非回转体；保留文件只读，不能上传公共服务。
- Q1.2：确认几何面身份对齐，再做现有特征库对照；若对齐不足，只报告零件级结果，不宣称面级准确率。
- Q1.3：建立工艺员独立真值（特征类别、目标面、参数、重叠归属）；区分脚本夹具与人工；统计按类别精确率、召回率、参数误差、面级 IoU/覆盖、拒识率、冲突率、性能、内存、失败原因。无真值则只报告一致性与候选覆盖。
- Q1.4：灰度 shadow 输出，不影响现有结果。审批后才进入 S5 算法融合。
通过标准：旧协议真实样件成功/拒绝清晰；同输入 hash/版本结果可重现；无错误自动确认；所有差异可定位到原始证据；失败不阻断现有 CAD/工艺链路；无意外外部网络。最终阈值由工艺负责人基于分层真值制定，不复制上游自报召回率作为企业验收。

## 7. Q2：AP242 重建的必要条件及限制
原始 STEP 可能完全没有 PMI；不能靠改 FILE_SCHEMA 或直接写 PMI JSON 就恢复丢失的制造数据。输入必须包含：
- 原始文件不可变证据及规范几何；
- 已审核 ManufacturingModel 中确认的尺寸类别/数值/单位/偏差表示、GD&T 公差框及有序基准、粗糙度、文本、材料等；
- 确认的几何目标及 AP242 可表达关系；不支持字段明确报出，不静默丢弃；
- 标准及版本、源 hash、审核版本、目标几何映射。
写出流程：
```mermaid
flowchart LR
  A[原 AP203/AP214 几何] --> B[可验证 AP242 几何基底]
  B --> C[重新核对目标面身份]
  D[已审核 ManufacturingModel] --> C
  C --> E[AP242 PMI 交换 JSON]
  E --> F[Quiddity / OCCT XDE 写入]
  F --> G[独立读回与几何/语义校验]
  G --> H[衍生文件审核/导出]
```
先验证 Quiddity 锁定版本是否支持直接把旧协议输入升级为合规 AP242；其公开 PMI 写入说明主要针对 AP242，不能未经验证假定支持 AP203。若拒绝，评估 OCCT XDE/STEPCAFControl_Writer 生成 AP242 几何基底（检查实际 OCCT/OCP 版本、AP242 输出配置与 XCAF PMI 能力）；基底转换后必须重新映射目标面及实体。禁止简单替换 header 协议字符串，禁止按旧 face index 直接回填。
上游公开命令示例（按锁定版本 --help 核验；json-import 需要相应构建特性）：
```bash
quiddity pmi read part.step
quiddity pmi check part.step part.pmi.json
quiddity pmi write part.step part.pmi.json -o written.step --mode add
quiddity pmi json validate part.pmi.json
quiddity pmi json import part.step part.pmi.json -o written.step
```
PMI JSON 与目标 STEP 源文本绑定，不能把读取自旧 STEP 的 JSON 直接写入新基底。严格校验 schema、source hash、目标引用、模式 add/replace/remove 的语义。优先新文件输出；replace 仅对用户明确授权的衍生副本；不覆盖原件或已审核档案。仅输出可表达且已确认字段；不完整要求列入导出报告，必要时阻断“完整 MBD”标签。图形化 callouts 标明 RECONSTRUCTED_GRAPHIC，不冒充 CATIA 原始排版，不能用重建图形 OCR 自证正确。

## 8. Q2 独立验证
- 写出后使用 Quiddity read/check 自校验，再用 OCCT/XDE 或 NIST STEP File Analyzer and Viewer 独立复核（https://github.com/usnistgov/SFA，支持多种 STEP schema 的实体/PMI 分析；使用环境与许可另核实，不默认其可在 Linux headless 生产运行）。
- 公开真值样件可参考 NIST MBE PMI Validation：https://www.nist.gov/ctl/smart-connected-systems-division/smart-connected-manufacturing-systems-group/mbe-pmi-validation 。
- 比较输入/输出实体有效性、固体数量、体积、面积、包围盒、形状偏差与拓扑映射；允许合理拆分/合并但须追溯，实际容差以工程标准和单位为准。逐条核对尺寸类型、数值、单位、上下偏差、基准顺序、修饰符、目标面、文本及图形显示；读回一致不等于独立正确，人工核查必需。
- 测试无 PMI AP203、已有 PMI AP242、缺语义/缺目标、冲突、不同单位、复合框、粗糙度不支持、导出中断；无确认关键字段时不得标完整输出。R20 是否能打开输出 AP242 不作承诺。
- 输出 AP242 衍生文件、导出 manifest（源 hash、基底 hash、目标 hash、审核版本、规则及 writer 版本、字段支持/拒绝、目标对应）、独立校验报告。原始 ManufacturingModel 仍为权威，AP242 是可选交换产物。

## 9. 交付、版本与回滚
POC 先独立目录/分支、feature flag off；记录锁定版本、依赖与模型授权、样件来源（真实厂内数据不提交）、命令、实际输出、性能、测试结果、失败原因及可复现报告。Q1 建议报告 docs/technical/Quiddity加工特征影子识别POC报告.md；Q2 单独报告 AP242重建与独立校验POC报告.md。回滚关闭适配器/功能开关，保留原始证据，现有加工特征与制造事实不受影响。未取得权重/依赖/授权、Linux 环境或人工样件时标 BLOCKED；不得将文档中的设计或上游示例宣称为本系统实测。
