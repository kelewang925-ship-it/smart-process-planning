# CATIA 原生语义、STEP 语义及图形 PMI 多源融合技术方案
> CAD-EXT-05 | V1.0 | 2026-12-09 | 待实施；S3 已完成阶段开发，S4 尚未开始。
> 本文为 V2.0 双引擎重构的增补与 S4.0 复审门禁。与旧报告不一致的安全语义以本文建议为准，实施须经测试与用户验收；不把报告的覆盖率当准确率。
> 配套：CAD-EXT-01 本地连接器、02 异构调度、03 原生图形、04 eDOCr2、06 Quiddity。

## 1. 目标与当前事实
目标：一个 Linux 权威业务数据链，支持用户本机 Windows CATIA COM、STEP 语义、原生/STEP 图形、现有 OCR 与 eDOCr2、可选二维图纸证据，统一进入现有 manufacturingModel。AI 负责提出结构化候选、解释冲突和补录建议，不是制造事实批准者。
S0/S1 修复原生 PMI 查询、审核、归档、重解析数据丢失；S1.1/S2 完成数据层和实机链路（旧 E2E 模拟选择首面、批量确认，归档仍 draft，不是制造正确性证明）。S3 报告单样件 165 CATIA 面/362 边，OCCT 213 面，117 组 1:1 VERIFIED、48 组 1:2 HIGH_CONFIDENCE；40 标注，37 有候选、0 自动确认；尺寸 17 中 16 被报作类型确认，仍需复审；原生公差上下限 4/17 成功读取。无人工真值数据集、多体未验证。报告自报 76 服务测试通过、141 Python 通过/27 skip、99 前端 API 通过、34/35 界面测试通过；不是本次文档创建重新运行的结果。
当前 GitHub S3 分支 refactor/cad-dual-engine-v2-s3，基于 main 53a8f2b；实际代码应以 Codex 开工时 git fetch 与 HEAD 为准。S3 新增 geometry_registry、geometry_mapping、pmi_association、semantics、identity，但尚未接入正式上传融合、native-design-hints 尚未生成，前端未改变。不得假定 S4 已完成。
参考仓库 docs/technical/CAD双引擎V2重构阶段报告-S0S1.md、CAD双引擎V2重构阶段报告-S1补充验收-S2.md、CAD双引擎V2重构阶段报告-S3.md、CAD双引擎V2重构执行台账.md、CATIA原生解析升级现状审计与CAD双引擎融合架构V2.0重构方案.md。

## 2. 架构、权威边界
```mermaid
flowchart TD
  A[本机 COM 原生模型 / 几何 / 图形] --> E[不可变证据清单]
  B[STEP 原生语义 / 图形 / 规范几何] --> E
  C[现有 OCR / eDOCr2 / 可选二维图纸] --> E
  E --> M[独立几何注册表与跨引擎映射]
  E --> N[标准化字段候选]
  M --> P[PMI 目标候选与独立校验]
  N --> P
  P --> H[原生设计提示与特征识别上下文]
  H --> F[既有 Python/JS 加工特征识别]
  P --> R[待审核制造要求]
  F --> R
  R --> U[工艺员确认与冲突处理]
  U --> V[唯一 manufacturingModel]
  V --> W[工艺规划输入 / 可选 AP242 导出]
```
原始证据、推导候选、确认事实分层。geometry-context 是作业内规范几何注册表；nativeFaceId/Quiddity face ID/STEP entity ID 各有作用域，不是同一标识。semantic-model、pmi-associations、geometry-mappings 为上游证据/候选，不是第二套业务事实。现有 manufacturingModel、cadResultSnapshot、processPlanningInput 等必须实际消费融合证据；制造要求不确定也要显示待审核，不得从列表丢弃。已确认档案不可变，复解析生成新版本。

## 3. S4.0：Codex 必须先完成的 S0～S3 复审
先读 AGENTS.md（如存在）、总设计/三份报告/台账，检查 git status、分支、提交、main 差异，不能覆盖已有工作。复核实际测试和源码，不因 DeepSeek 报告写完成而直接通过。以下是上轮源码审查发现的待复现问题，若已修则提供实际证据；不得重复开发：
| ID/级别 | 位置/问题 | 修复及最低验收 |
|---|---|---|
| A01 P0 | fusion/geometry_mapping.py classify 只累计一致项，面积+形心+周长可忽略半径/轴向冲突；最终 chosen 按全部面积候选取最高分，与 classify 的 positioned 候选集合不一定一致 | 明确必要、支持、矛盾、不可用证据；硬冲突否决；选择与判定使用同一对象；同面积形心但不同半径/轴向反例必须不确认 |
| A02 P0 | split_merge_candidates / map_geometry：面积和、共享边、加权形心不足证明同支撑曲面；verified[0] 可能选第一个等价组合；坐标系未验证仍用位置；仅两片组合 | 圆柱轴线共线/半径、平面共面、锥角及轴线等曲面证据与覆盖边界；位置仅在已验证坐标系下使用；多等价 AMBIGUOUS；未知参数降级；明确两片限制，超出不硬凑 |
| A03 P0 | _merge_pass 将 CANDIDATE 写入 geometryIds；冲突行仍保留 geometryIds；audit 将多对一合法组视重复认领；候选记录截断 | 使用映射组 nativeFaceIds、confirmedGeometryIds、candidateGeometryIds；未确认/冲突不得出现在 confirmed 字段；按组校验守恒、排他与完整引用；保留全部有效候选或可追溯分页，截断需显式 |
| A04 P0 | semantics/builder.py _dimension_entity 遍历 PMI candidates，rules.classify_dimension 将单类型吻合升级 CONFIRMED_BY_GEOMETRY（报告 16/17） | 已确认关联与候选分离；图形/原生明确类型、已证实几何或人工确认才确认；未验证候选仅 INFERRED/HYPOTHESIS；重算统计 |
| A05 P0 | rules.normalize_tolerance 把 Limits 失败与未注混同；以与公称值比例判断偏差/绝对极限 | 逐条采集调用状态；UNREADABLE、NOT_SPECIFIED、SPECIFIED、REPRESENTATION_UNKNOWN、CONFLICT 分开；不自动套一般公差；0 与 null 区分；类型/单位/正负号未知不补默认 |
| A06 P0 | pmi_association._candidate 读取冲突/候选 geometryIds；_verdict 用具体特征+唯一候选+映射状态提升 VERIFIED；builder geometryFaces 候选并集易被业务误用 | PMI 目标关联与跨引擎映射独立；特征链与唯一候选不足以证明 PMI 归属；候选/确认字段严格分离；人工确认校验权限、作用域、几何有效性、依据、revision、冲突 |
| A07 P1 | geometry.scope_check 仅用辅助体名称比对引用；frame_check 中位偏差/部分面积匹配不足证明全部坐标系及体归属；边中点接口语义待核 | 单体限定、明确范围证据，核实单位/坐标系/容差、斜轴多体降级；确认 GetCenter 对圆边代表圆心而非普遍中点的可能性；无独立依据禁用相关证据；不能把 165/213 覆盖作为普遍结论 |
| A08 P0 | identity.scopeKey/重复检测未接入前端；原始文件字节 hash 与 JSON 分段摘要混用风险；重解析 source/STEP/旧识别包复制校验需复查 | 所有文件真实 SHA256 校验，使用已验证的字节；scopeKey+标注身份+版本+冲突检测参与业务键；缺摘要 UNKNOWN，防止重算洗白；禁止跨版本盲继承 |
| A09 P1 | S3 人工真值集缺失；旧 E2E 只是脚本确认；StepPmiDetails 时序失败 | 先复现并保留安全断言、改善测试等待而非掩盖；建立人工签署真值，区分测试夹具与实机；多样件不足可做 shadow 但不正式发布自动确认 |
| A10 P0 | analyze.py 注册表写盘在识别后，hints 读取在前；旧 matcher/unified_package 可能仍是可调用旁路 | 实际调用图核对，统一注册表；几何/融合/hints 必须在特征识别前；旧危险路径停用或隔离兼容，不能绕过安全门禁 |
| A11 P0 | 原生与 STEP 产物可能来自不同文件；本地客户端依赖共享路径，CATIA 服务 Windows import 可能阻塞 Linux | 校验 sourceHash、stepHash、jobId/attemptId、产物版本与 parent hashes；分离 COM 与纯融合模块，真实 Linux import/运行测试 |
开工步骤：记录 HEAD 与环境；在独立开发分支复现反例；先新增失败测试再修复，记录修改文件/行号/真实执行结果，更新执行台账；核查 S1.1 证据完整性、原生/旧包来源、部分成功、旧档案与 STEP 兼容；P0 不通过停止，不进入 S4 正式接线；不得修改已发布特征算法、数据库历史档案或原件。无真实 CATIA/样件标 BLOCKED，允许完成安全的静态修复/夹具验证，但不宣称实机验收。S4.0 报告建议 docs/technical/CAD双引擎V2重构阶段报告-S4.0复审.md。

## 4. 多源证据及字段级契约
| 来源 | 能力 | 约束 |
|---|---|---|
| CATIA_COM | FTA、设计参数、特征级几何引用 | 读到才记录；失败不同于未注 |
| CATIA_GRAPHIC | 原始图形/视图截图 | 原生标注关联另行验证 |
| STEP_SEMANTIC | 实际 STEP 语义实体 | 保留协议、entity/units/placement/目标证据 |
| STEP_GRAPHIC | 图形曲线/框格/字形 | 投影与关联可追溯 |
| OCR_EXISTING / OCR_EDOCR2 | token 与字段候选 | 共用一张图不是两份独立事实 |
| OPTIONAL_DRAWING | 经授权二维 PDF/工程图 | 必须核对零件、版次、图纸 scope；不合并独立 MBD 工具项目 |
| ENGINEER_REVIEW | 用户审核结论 | 权限、理由、revision、时间及证据 |
| AI_ASSISTED | 辅助解释与建议 | 不自动确定字段或目标 |
```json
{
  "schemaVersion":"manufacturing-evidence/v1",
  "scopeKey":"<source-scope>","jobId":"JOB-001",
  "requirementKey":"<scope+annotation-identity>",
  "kind":"DIMENSION",
  "fields":{
    "nominal":{"value":15,"status":"OBSERVED","evidenceIds":["E1"]},
    "dimensionType":{"value":null,"status":"HYPOTHESIS","alternatives":["DIAMETER","LENGTH"],"evidenceIds":["E2"]},
    "unit":{"value":null,"status":"UNKNOWN","evidenceIds":[]}
  },
  "association":{"confirmedGeometryIds":[],"candidateGeometryIds":["S001-F000001"],"status":"CANDIDATE"},
  "semanticStatus":"PARTIAL","confirmationStatus":"PENDING",
  "evidence":[{"id":"E1","source":"CATIA_COM","artifactId":"ART1","sha256":"<64hex>","nativeKey":"标注集.1/尺寸.3"}]
}
```
示例非真实制造数据。字段状态 OBSERVED/CONFIRMED_BY_SOURCE/INFERRED/HYPOTHESIS/UNKNOWN/UNREADABLE/CONFLICT/MANUALLY_CONFIRMED；观察到数值不等于字段语义完整。单独记录 acquisitionStatus、semanticStatus、mappingStatus、confirmationStatus、readiness。状态值与现有契约通过适配器迁移，避免另造不兼容业务枚举。真实文件 byte SHA256 与 semanticSha256、geometrySha256、sourceSha256 独立；语义摘要对无序集合规范化，对基准/复合框/上下限保序，规则版本参与。

## 5. 融合判定算法
1. 核对源、版本、单位、坐标系、原始证据真实性、生产者与规则版本，验证 artifact manifest；源不一致阻断，不按相同零件名合并。
2. 标注身份优先显式实体/原生键，结合 scopeKey、位置/可见性/原始图形；一对多或无法唯一对应保持候选组，重复/冲突不静默去重。纯文本可无几何目标；全局要求 scope=part。
3. 按字段提取与规范化：寸法符号与单位、实际公差表示、GD&T 类别/材料条件/有序基准、粗糙度参数、材料/热处理/表面处理/检验。保持原文及可定位证据；标准及版本由企业规则选择，不声称通用 ISO/ASME 规则覆盖。
4. 有明确语义的原生/STEP 证据优先，但不覆盖冲突；两份来源一致是佐证、不是多数投票。OCR 补齐缺字段须保留图像与 token；数值一致且类型未知仍为候选。来源冲突显示差异并强制人工确认；不得自动替换已确认项。
5. 几何关联按 CATIA PMI→原生引用候选、原生面↔OCCT 独立映射、PMI→规范目标三个步骤；图形引线只能在可靠坐标变换/可证对应下提供佐证。不因构造特征同名或唯一候选直接确认。几何状态 CANDIDATE/AMBIGUOUS/CONFLICT/UNRESOLVED 禁入确认字段。
6. 形状公差无基准可 NOT_APPLICABLE；其他类型按已选标准及真实语义区分 REQUIRED/OPTIONAL/UNREADABLE/MISSING/UNVERIFIED；接口失败不是设计错误。粗糙度 UNKNOWN 不默认 Ra；尺寸 UNKNOWN 不默认 LINEAR；长度参数推断单位不得给角度。
7. 工艺员审核界面展示原始图形、原生字段、各来源差异、候选面联动、校验问题、修改理由。关键要求未确认或冲突未解决时禁止进入已确认推理事实；已有设计数据全部进入待审核，不因无绑定删除。AI 建议不改库、不替代用户确认。
8. 归档生成现有 manufacturingModel；processPlanningInput 只获取确认且满足绑定/适用范围/值/单位/校验的事实。归档可按原有草稿策略保存未确认项，但 readiness 不得虚报。新增证据影响已审核快照时创建新版本，要求重新核对。

## 6. S4 正式接线顺序
S4.1 建立 provider/orchestrator，兼容 local 开发、remote Agent 与 STEP-only（CAD-EXT-01/02）。S4.2 拆 analyze.py 的逻辑阶段，在同一 geometry registry/拓扑上下文完成几何提取→融合→hints→特征识别；不能重复读取 STEP 后用序号对齐。S4.3 接入安全的 S3 模块，按实际调用关系产生并消费 native-model、native-geometry、input.step、geometry-context、geometry-mappings、pmi-associations、semantic-model、evidence-identity、native-design-hints；可选图形/OCR/Quiddity 由 feature flags 隔离。S4.4 验证 GeometryContext / ctx.nativeHints() 在已发布算法运行前可读取正确的上下文，算法策略修改留 S5。S4.5 修改 cadEvidence/nativeRecognition/cadRequirements/manufacturingModel/cadResultSnapshot/归档/重解析/规划输入，保留 STEP/CATIA_FOLDER 兼容，Java 生产链与 Node 开发链分别验证。S4.6 真实 E2E、降级、多样件及报告。不能仅顺序执行 CLI 生成无人消费文件。
部署扩展按 CAD-EXT-02；OCR 与 Quiddity 独立环境，允许无 Agent 的 STEP-only；CATPart 无 Agent 等待或显式替代；图形失败不抹除 COM/STEP。所有可选 POC 不阻断 S4 核心；S4 通过后再正式集成，S5/S6/S7 未经用户验收不得提前开始。

## 7. 验收矩阵与交付
| 测试场景 | 预期 |
|---|---|
| CATPart 实机、AP203 无 PMI | 原生语义+规范几何+待核候选正常，STEP 无 PMI 不伪造 |
| AP203 ed2/AP214 图形 PMI | 有图形时可提取；关联可追溯，未读字段保留未知 |
| AP242 公开样件 | 语义直读、图形及冲突独立比较 |
| 无 PMI STEP | 没有虚假制造标注，仍可几何解析 |
| 矛盾字段/重复名/同尺寸多面 | 不自动确认，审核可见 |
| 原件、映射、图形文件删改、重解析 | hash/作用域失败阻断；旧档案不改写 |
| 弱证据/拆分合并/多体/斜轴 | 候选或未解决，不能以面积覆盖硬绑定 |
| 用户确认与复开 | 证据、revision、审核人、原文及适用范围保持 |
| 真实规划输入 | 只有已确认合法事实；未核关键项阻断 |
| Agent 离线/COM 阻塞/OCR 失败 | 独立状态，保留已有数据，合法降级 |
人工真值至少覆盖 A092-0003 与可获得的其他轴类/非回转体样件、公开 NIST MBE PMI 测试案例；人工签署每条字段/几何目标；无条件时报告实际限制。覆盖率、算法一致性、守恒不是准确率；分别统计候选覆盖、字段精确率、目标精确率、拒识及错自动确认；测试范围内错自动确认=0，不保证普遍正确。
执行现有 services/catia-parser pytest、backend/cad-analysis pytest、frontend CAD API/功能 Vitest、ESLint/build、实际 Windows/Linux E2E；核实 pytest 跳过原因；不能删断言、放宽业务门禁。输出 S4.0 复审报告、S4 阶段报告、执行台账、代码/测试/可复跑命令、兼容/性能/部署及回滚说明；用户确认后才进入 S5。仅文档提交不代表实施。
