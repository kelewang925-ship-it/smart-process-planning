# 零件制造数据模型与工艺推理输入规范 V1.0

> 项目：smart-process-planning（智能工艺系统）  
> 基线：main / `5061beedfe37208d3b8b372893be104e0dae2508`，2026-12-02  
> 性质：增量技术设计与 AI 开发执行规范（待实施、待验收）  
> 范围：典型轴类及非回转体活塞杆；保留现有 React/Vite、Node 本地业务模式、Python/OCP 和后续 Java/MySQL 迁移路线。

## 1. 建设目标与边界

把同一零件版本的几何、加工特征、PMI、人工审核和零件级制造要求整理成可追溯、可计算、可版本化的统一制造模型；再结合任务生产条件生成独立、不可变的工艺推理输入。不是重新开发 CAD 解析、PMI OCR、特征库、档案页面或工艺工作台。本阶段不实现完整工艺路线推理、不批量生成三库数据、不强制迁移 Java/MySQL、不新增重复页面。PMI 语义化与本任务并行，通过稳定的候选数据接口衔接。

完成标准：真实任务可取得专属、已校验的结构化制造信息，而非仅取得显示字符串或公共演示数据；未识别、未确认、未知和不适用均可区分；任何数值可追溯其来源。正式生产发布仍需后续工艺校验与审批。

## 2. 基线代码审查

| 现有模块 | 已实现的行为 | 本阶段处理 |
|---|---|---|
| `backend/cad-analysis/analyze.py` | `result.json` 包含 geometry、features、shaftProfile、topology、cavityConnectivity、pmi、featureDefinitions 等 | 保留产物，添加统一适配，不改变解析算法 |
| `frontend/src/api/cad/localCadAnalysis.js` | `review.json` 管理特征、角色、忽略项和制造要求审核；revision 并发检查 | 复用审核及版本机制，完善证据作用域 |
| `cad/recognitionFolder.js` | 识别包完整性校验，导入 partNumber、features、profile、pmi、requirements 等 | 保留源数据和外部 ID，显式映射，不按名称盲合并 |
| `cad/cadRequirements.js` | STEP、CATIA、人工制造要求汇总；默认 pending、required=false | 扩展结构化值、适用范围、系统必核原因、冲突管理 |
| `cad/cadResultSnapshot.js` | `buildCadSnapshot()` 生成 schemaVersion:1 档案；原图折线改为引用；`releasedCadFacts()` 筛选已确认项 | 保留 V1 读取；新增 V2 契约和结构化推理视图 |
| `cad/localCadResults.js` | 档案按 lineage/job/review revision 版本化；保存阻止未确认特征；发布阻止必核 pending；同档案发布幂等 | 扩展门禁、产物哈希、冻结模型；沿用入口 |
| `localTasks.js` | 发布档案创建任务，绑定 analysisResultId/version；真实特征来自 releasedCadFacts；默认空路线/工序；材料待填 | 增加任务条件与 input snapshot；真实任务不得回退公共演示数据 |
| `CadResultsPage.jsx`、`RequirementReview.jsx` | 档案列表、详情、导出、发布、制造要求核对 | 原页面增量扩展 |
| `step_pmi_projection.py`、`step_pmi_ocr.py`、`step_pmi_rules.py` | 独立 CLI 基线，投影、OCR 和文本候选规则；部分真实样例验证 | 仅定义交接契约，候选接入由 GPMI 专项完成 |

基线已实现“CAD 解析档案→工艺任务”；不应沿用旧审查结论称其完全未打通。`releasedCadFacts` 目前输出源信息、单位、尺寸、确认特征、确认要求及 pending 列表；特征编码、结构化公差/粗糙度、基准、跨特征关系等不足。确认值 `value` 当前为字符串（最多 120 字符），不是机器可比较的制造数值。`buildCadSnapshot` 未显式保留 topology/cavityConnectivity 的引用；识别包中原生 profile/features 未完整进入档案的 catia 子对象。CATIA 辅助 PMI 当前没有内部几何面映射，保留 sourceFeatureIds。不得假定已完成映射。

基线图形 PMI 验收文档记录 A092 图形投影通过，尺寸 OCR 得到候选，粗糙度存在误读，形位符号漏识；CLI 候选尚未接入业务审核。此处仅引用已有测试报告，未重新执行。

## 3. 三层业务契约（原始文件与作业产物仍独立保留）

| 层 | 生产者 | 用途 | 可变性 |
|---|---|---|---|
| CadAnalysisEvidence | 现有 Python、CATIA 适配器及审核模块 | 原始证据、几何、图形、识别候选 | 原始产物只读；审核按 revision 更新 |
| ManufacturingModel | 新增制造模型组装器 | 描述零件本身的几何与制造要求 | 每次保存形成不可变版本 |
| ProcessPlanningInput | 任务输入组装器 | 冻结制造模型、生产条件和约束；供工作流读取 | 每次确认形成新版本，旧运行不受影响 |

不把生产批量、设备选择、工艺路线写进零件本身的制造模型；毛坯设计要求可属于零件模型，具体选用毛坯属于任务输入。原始图形和大体积网格不直接进入 AI prompt。通过授权查询接口按需获取证据。

沿用档案 `cad-results` 保存 V2 payload；具体拆分文件或表可后续评估。`schemaVersion` 与档案 `version` 独立：前者是结构版本，后者是内容版本。V2 不覆盖 V1。禁止创建与原档案竞争的数据源。

## 4. ManufacturingModel V2 字段规范

| 字段 | 类型 | 来源/规则 |
|---|---|---|
| schemaVersion | integer | 2 |
| source | object | jobId、lineageId、reviewRevision、源格式、文件名、源文件与 STEP 哈希、解析器版本 |
| part | object | 编号、名称、设计版本、零件类型、材料及材料状态；未知为 null |
| units | object | 长度 mm、角度 deg、粗糙度 μm（仅明确单位后换算） |
| geometrySummary | object | 外形尺寸、体积、主轴、主轮廓；保留来源和测量定义 |
| assets | object | 受控的原始文件、几何、拓扑、空腔、GLB、PMI 图形等引用和哈希 |
| features | array | 已确认及待核的制造特征实例；保留识别来源、参数、面角色、父子关系 |
| requirements | array | 独立制造要求；一项可跨多个几何面或加工特征 |
| datums | array | 基准标识、基准目标、定义及引用，保留次序和修饰符 |
| relations | array | 可证实的同轴、相交、包含、空间关系；与设计公差分开 |
| globalRequirements | array of IDs | 引用零件级要求，如热处理、镀层、未注公差、去毛刺 |
| coverage | object | 已识别/未覆盖/忽略面、未恢复标注、数据源完整性 |
| validation | object | error/warning/info、blockingIssues、readiness、校验版本 |

保持 `code` 或 `feature.definition.code` 原有编码（如 SHAFT_RING_GROOVE）；不要新建 T/H/M/C 编码替换现有 ID。规范编码可作为别名。每个特征 ID 必须在档案版本内唯一。保留原 `id`、`faceIds`、`faceRoles` 和 `parameters`，必要时增加映射。复合特征用 `childFeatureIds` 表示；不可把每个子特征重复计为加工任务。区分 geometric face 与 manufacturing feature。

### 4.1 示例（虚拟数据，不代表实际厂内零件）

```json
{
  "schemaVersion": 2,
  "source": {
    "jobId": "example-job",
    "lineageId": "example-lineage",
    "reviewRevision": 3,
    "format": "STEP",
    "fileName": "example.stp",
    "stepSha256": null,
    "parserVersion": null
  },
  "part": {"partNumber": null, "partName": "示例活塞杆", "designRevision": null, "partTypeId": null, "material": null, "materialState": null},
  "units": {"length": "mm", "angle": "deg", "roughness": "um"},
  "geometrySummary": {"sizeMm": [40, 40, 150], "volumeMm3": null, "mainAxis": null, "shaftProfileRef": "geometry-profile"},
  "assets": {"geometry": {"ref": "geometry", "sha256": null}, "topology": null, "cavityConnectivity": null, "model": null},
  "features": [{
    "id": "F101", "code": "SHAFT_EXTERNAL_CYLINDER", "type": "shaft_external_surface", "name": "外圆",
    "faceIds": ["S001-F000001"], "faceRoles": {}, "parameters": {"diameterMm": 40},
    "status": "confirmed", "source": "geometry_rule", "childFeatureIds": [], "requirementIds": ["REQ-001"]
  }],
  "requirements": [{
    "id": "REQ-001", "kind": "surface_roughness", "scope": "feature", "featureIds": ["F101"], "faceIds": ["S001-F000001"],
    "rawText": "Ra 0.8", "normalizedValue": {"parameter": "Ra", "value": 0.8, "unit": "um"},
    "evidence": [{"source": "manual", "annotationId": null, "ref": "example-evidence"}],
    "recognitionStatus": "manual", "mappingStatus": "confirmed", "confirmationStatus": "confirmed", "required": true,
    "review": {"reviewerId": "example-user", "reason": "示例：人工核对原图", "reviewedAt": null}
  }],
  "datums": [], "relations": [], "globalRequirements": [],
  "coverage": {"unresolvedFaceIds": [], "unresolvedAnnotationIds": [], "sourceCompleteness": "unknown"},
  "validation": {"status": "partial", "issues": [{"code": "MATERIAL_UNKNOWN", "severity": "warning"}], "readiness": "draft"}
}
```

示例中的哈希与缺失项是占位，不得作为可发布的真实数据。生产环境引用由服务端生成，不能接收任意磁盘路径。每个引用包含所属 job/档案版本、类型、内容哈希；校验引用存在及权限。

## 5. 制造要求结构化与 PMI 交接

### 5.1 核心原则

现有 requirementLabels 的 tolerance/roughness/dimension/datum/other 继续作为 UI 分类，增加更细的 canonical kind。禁止通过 UI 名称或 OCR 置信度直接决定制造含义。候选、确认值、原文分别存储；仅已确认且结构化校验通过的数据进入可信推理事实。原始 PMI 保留，多个来源不一致时建立冲突，不默认覆盖。

| canonical kind | normalizedValue 内容 | 必要校验 |
|---|---|---|
| dimensional_size | dimensionType、nominalValue、unit、quantity、上下偏差/极限尺寸、fitDesignation | 0 有效；H/h 不得折叠；上下偏差顺序和单位正确 |
| geometric_tolerance | toleranceType、value、unit、zoneShape、datumReferences、modifiers、frames | 保留基准顺序、复合框和公差带修饰；不丢弃未知字段 |
| surface_roughness | parameter、value、unit、materialRemovalRequirement、其他附加条件 | 裸数字不能直接认作 Ra；单位与符号需有证据 |
| datum | label、datumType、targets、modifiers | 区分基准定义与公差对基准的引用 |
| thread | designation、diameter、pitch、hand、toleranceClass、length、unit | 未标注的螺纹参数不从光柱或光孔推断 |
| material | grade、standard、condition | 牌号与材料状态分开 |
| heat_treatment | method、hardnessScale、hardnessRange、depth 等 | 硬度标尺不可混用，保留源技术文本 |
| surface_treatment | method、coatingThickness、unit、scope 等 | 处理前后尺寸要求不能猜测 |
| general_tolerance / general_roughness | standardRef、class、scope、exceptions | 优先显式局部要求，冲突待核 |
| technical_note / other | text、standardRef、scope | 可保留确认文本，但不得充当结构化数值 |

### 5.2 PMI 候选交接接口

GPMI 生产候选；制造模型只消费标准化候选对象。建议字段：candidateId、annotationId、sourceJobId、stepSha256、sourceEntityIds、rawText、kind、normalizedValue、recognitionMethod、confidence、ruleVersion、assetRefs、mappingEvidence、issues、status。默认 pending。支持多候选及同一标注多个要求；候选 ID 与源标注 ID 不混用。

- STEP 原生语义：保留完整原始字段，转换到统一结构。
- 图形语义化：保留投影、OCR 结果、规则版本、候选及错误证据；绝不默认确认。
- CATIA 辅助：保存源 feature IDs、源 PMI ID、manifest/checksum；无可靠映射则标记 unlinked，不使用同名自动确认。
- 人工录入：保存修改前后值、核对依据、操作者、时间和关联面/特征。复用已有核对界面。
- 合并规则：先通过同源标注、可靠实体引用或经人工确认的映射判定同一要求，再合并来源。文字相同或投影哈希相同不足以证明是同一条制造要求。冲突保留两条证据，等待核对。

### 5.3 关联及审核失效

要求 scope 取 feature / face / multi_feature / part / unresolved，区分“零件级”与“尚未关联”。几何引用与特征关联独立；边引用推得邻接面不自动等价于精确制造作用面。审核记录绑定规范化值、源哈希、目标面/特征、候选版本及规则版本。任一影响确认含义的内容变化须将对应确认降级 pending，不仅限于现有 manual scope 检查；无关字段变化不得破坏有效确认。重解析的新面 ID 必须重新匹配并复核，不能按编号继承。

## 6. 完整性门禁与异常处理

当前 `required:false` 默认值意味着未标为必核的 pending 项可通过档案发布；这不能等同于制造数据完整。新增 systemRequired 与 userRequired 及 requiredReasons，系统计算的硬性项不得通过取消勾选绕过。具体厂内规则待工艺员确认；初期使用保守的数据完整性规则，不擅自发明制造阈值。

| 等级 | 典型情况 | 行为 |
|---|---|---|
| error | 引用断裂、单位非法、重复 ID、已确认值与证据冲突、关键标注未核对 | 阻止可信推理输入；保留诊断 |
| warning | 材料未知、非关键标注未确认、未覆盖面、数据源完整性未知 | 可保存草稿；按任务阶段决定是否阻止 |
| info | 经过说明的不适用、已审核忽略项 | 保留依据，不视作缺失 |

明确 draft、ready_for_candidate_planning、ready_for_final_planning 三态。档案可保存并继续核对；允许在合规门禁下创建工艺任务补录生产条件，但未确认关键制造要求不得进入正式推理。候选试算必须显式标注缺失及假设，不能下发正式工艺。已知无标注、解析失败、源文件未知、无适用要求分别记录。关键尺寸、材料、精度、粗糙度、跨特征公差等按实际工艺决策需要计算门禁，不一刀切要求每个面都有 PMI。人工忽略须说明理由。

## 7. ProcessPlanningInput V1

在现有任务创建/特征确认阶段绑定档案版本；补齐任务条件后冻结独立输入。每次重推理记录 inputId/hash、工作流版本、知识/规则/资源及主数据版本。若三库尚未准备，记录缺失并阻止正式路线，不生成虚构设备或规则。

```json
{
  "schemaVersion": 1,
  "inputId": "PPI-example-v1",
  "taskId": "GY-example",
  "inputVersion": 1,
  "manufacturingModelRef": {"archiveId": "CAD-example", "version": 2, "sha256": null},
  "partTypeId": "PT-example",
  "sceneId": "SC-example",
  "material": {"grade": null, "condition": null, "evidenceRefs": []},
  "blank": {"type": null, "dimensionsMm": null, "source": null, "allowance": null},
  "production": {"batchSize": null, "productionType": null, "equipmentScopeIds": []},
  "constraints": {"requiredMethodCodes": [], "excludedMethodCodes": [], "externalProcessingAllowed": null},
  "catalogVersions": {"knowledge": null, "rules": null, "resources": null, "masterData": null},
  "workflowVersionId": "WF-example-v1",
  "validation": {"readiness": "draft", "blockingIssues": ["MATERIAL_UNKNOWN", "CATALOG_UNVERIFIED"]}
}
```

其中 `catalogVersions` 不能只有可变数据 ID 列表，需冻结版本/哈希或有效记录快照。现有 masterRows 和 quotaSettings 可复用；批量业务输入不要与默认定额分摊批量混同。对于真实零件，材料已经由可信证据确认时不再重复强制填写；不存在可信值时保持缺失。毛坯未知可作为后续候选分析问题，禁止默认为棒料。

提供受控精简视图（建议 `getPlanningFacts(inputId)`）：保留特征 code、参数、独立结构化要求、基准/关系、证据 ID、生产条件、未解决项。大图形、几何顶点、OCR 全量日志不进入提示词。未确认候选可单独显示为待处理，不混入确认事实。现有 `releasedCadFacts()` 继续作为旧 UI 兼容接口；避免把其字符串值用于数值规则比较。

## 8. 与现有前端、接口、持久化的衔接

- 保留 `CadResultsPage` 的档案列表/详情/导出/发布，增加制造模型完整性摘要、零件级要求、冲突、未映射项及结构化字段查看。
- 保留 `RequirementReview` 核对入口，按 kind 显示结构化编辑表单，同时保留原文、图片、候选和核对依据。复杂标注允许原文确认，但标明未结构化，不自动成为数值规则输入。
- 工艺任务第一节点显示已绑定档案版本、材料、毛坯、批量等待补项；确认后生成 input snapshot。任务的制造模型不可因档案新版本自动替换。
- 现有档案 GET、publish、任务节点 GET/action 接口兼容扩展。可增设只读 `/tasks/{id}/planning-input`、明确的冻结输入操作；具体路由先检查 endpoints.js 及 OpenAPI，不重复创建已有接口。
- 保留现有本地 JSON 事务；建议在 `cad-results` payload 保存制造模型或其不可变引用，在 task-details 或独立受事务保护的数据表存 input snapshots。根据数据体积决策，不强制一次性存全量网格。所有写操作检查 ownerId、权限、expectedRevision；发布与任务绑定需原子性、幂等性；并发或失败不可生成孤立任务。
- V1 档案只读适配：可确定字段转换，未知字段保留空及迁移诊断；不因迁移将已确认文本升级为已验证数值。重新审核并显式保存 V2。历史已发布任务继续读取原版本。禁止无依据推断或覆盖历史数据。
- 真实 CAD 任务应 fail closed：档案缺失或引用损坏时明确报错，不能回退 `db.features`、公共工序/路线/参数建议；保留旧演示任务但显式 demo 标记。参考历史实例只作为候选，不作为已确认路线。

## 9. 建议实现文件与 AI 执行步骤

实际目录由 AI 在检查最新仓库后确定；不另建平行业务模块。以下名称是建议。

| ID | 任务 | 主要落点/验收 |
|---|---|---|
| MDM-00 | 再审查最新代码及 GPMI 接口 | 输出字段映射、数据源和冲突清单；先检查工作区未提交改动，不覆盖并行开发 |
| MDM-01 | 定义 JSON Schema 及枚举 | `cad/manufacturingModel` 相关模块、schema 文件；V1/V2 契约及示例通过校验 |
| MDM-02 | 实现三类适配器及统一组装 | STEP、CATPart 转换、CATIA_FOLDER；保持原始几何和 PMI 引用、特征编码及父子关系 |
| MDM-03 | 结构化制造要求 | 复用 cadRequirements/cadResultSnapshot；确认文本转结构化需明确证据，独立 pending 候选接口 |
| MDM-04 | 关联、去重、冲突、确认失效 | 证据完整、跨特征公差、来源冲突及重解析测试 |
| MDM-05 | 数据完整性校验与门禁 | 可保存草稿；系统必核不能被取消；状态与诊断机器可读 |
| MDM-06 | 档案版本与兼容 | localCadResults；历史只读、同版本幂等、旧档案仍可查看，新增 V2 导出 |
| MDM-07 | 工艺任务输入组装及冻结 | localTasks、TaskWorkbench；补录、输入版本与哈希、真实任务禁止演示回退 |
| MDM-08 | UI 增量与查询契约 | CadResultsPage、RequirementReview；结构化值及来源展示、缺失处理、精简推理视图 |
| MDM-09 | 回归测试及文档 | 保留原有测试；真实样件和合成对照验证；输出运行日志、已知限制 |

可先执行 MDM-00/01/02/05/06/07 的基础部分，MDM-03/04 与 GPMI 并行联调。不要等所有 OCR 功能完成才建立制造模型；未接入的识别结果以 pending/unknown 保留。禁止把本任务扩展为重写工作流、生成正式工艺或批量填充三库。

## 10. 测试验收清单

| 测试 | 必须验证 |
|---|---|
| 单源真实 STEP | 几何、特征、源 PMI、审核结果一致；无语义项保留 pending |
| 同源 CATPart / STEP | 实际环境可用时验证转换保留率；缺少 CATIA/授权标记未验证 |
| CATIA_FOLDER | manifest/checksum 完整；源特征与标注保留；映射不确定不冒充已确认 |
| 双零件隔离 | 两个不同零件/任务特征及要求不同；无公共样例回退；跨用户访问拒绝 |
| A092 真实样件 | 依据原图与已知验证记录检查尺寸、公差、粗糙度的证据链；OCR 误读不能入可信事实 |
| 数值边界 | 零偏差、小数、负偏差、H/h、角度与长度单位、粗糙度裸数字、未知值 |
| 跨特征与复合特征 | 基准顺序及共同公差保留；子特征不重复；相同标注表现不误合并 |
| 冲突与缺失 | 不自动覆盖；mandatory pending 拦截；not_applicable 必须有依据 |
| 版本与重解析 | 新审核不改变旧档案；任务锁定版本；证据变化使确认失效；重复发布幂等 |
| 损坏引用 | 拒绝发布或生成可信输入；不回退演示数据 |
| 兼容性 | V1 档案、原 CAD viewer、特征审核、档案发布和现有六节点 UI 不回归 |
| GPMI 联调 | 候选接入后保持 pending，人工确认后才能进入可信结构化要求 |

建议选 A092-0003 作为首个基线，再选不同孔/叉耳/外圆结构的已授权真实样件及无 PMI/冲突合成对照。仓库包含疑似真实零件数据，测试报告和导出样例不得扩大披露范围。不得把静态审查或合成 fixture 当作真实联调通过。报告列出未运行、跳过及既有失败项。

测试命令以仓库实际配置为准：`npm test`、`npm run lint`、`npm run build`（frontend）；`python -B -m unittest discover -s backend/cad-analysis -p 'test_step_pmi*.py'`（已配置 CAD 环境）；新增制造模型专项 Vitest 和任务联调测试。记录执行环境和结果。

## 11. 最终交付清单

1. ManufacturingModel V2、ProcessPlanningInput V1 JSON Schema 与字段映射说明。
2. 统一制造模型组装器、要求结构化适配器、校验器、输入快照服务。
3. 现有档案和任务接口/页面的增量改动及 V1 兼容策略。
4. 至少一个真实样件的可追溯制造模型与推理输入草稿；不确定字段明确标记。
5. 自动测试、运行记录、未解决问题清单、变更文件说明；后续工作流设计可直接引用输入契约。

## 12. 基线证据与限制

- [本次基线提交](https://github.com/kelewang925-ship-it/smart-process-planning/commit/5061beedfe37208d3b8b372893be104e0dae2508)
- [cadResultSnapshot.js](https://github.com/kelewang925-ship-it/smart-process-planning/blob/5061bee/frontend/src/api/cad/cadResultSnapshot.js)
- [cadRequirements.js](https://github.com/kelewang925-ship-it/smart-process-planning/blob/5061bee/frontend/src/api/cad/cadRequirements.js)
- [localCadResults.js](https://github.com/kelewang925-ship-it/smart-process-planning/blob/5061bee/frontend/src/api/cad/localCadResults.js)
- [localTasks.js](https://github.com/kelewang925-ship-it/smart-process-planning/blob/5061bee/frontend/src/api/localTasks.js)
- [档案回归测试](https://github.com/kelewang925-ship-it/smart-process-planning/blob/5061bee/frontend/src/api/cad/localCadResults.test.js)
- [图形 PMI 投影与识别阶段验收](https://github.com/kelewang925-ship-it/smart-process-planning/blob/5061bee/docs/technical/图形PMI投影与识别阶段验收.md)

本设计依据指定提交的核心代码和已有验收记录，未本地运行项目，也未更改仓库。V2/V1 新契约、字段名、门禁阶段和实现文件名是本次建议，不代表仓库已实现。具体厂内制造规则、审批要求及设备能力需用户/工艺人员确认。
