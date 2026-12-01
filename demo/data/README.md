# 演示数据（demo/data）

页面演示使用的数据，按业务表拆成独立 JSON，前端只读不写。字段命名对齐《智能工艺系统前后端开发文档》4.2 的业务实体与 5.3 的产物契约，后续接入后端时可直接映射为接口返回结构。

## 文件与业务表

| 文件 | 对应业务表 / 契约 | 主要字段 | 使用页面 |
|---|---|---|---|
| `tasks.json` | `tasks` | `id`、`code`、`part`、`scene`、`workflow`、`workflowVersion`、`currentNode`、`nodeKey`、`status`、`todoCount`、`owner`、`updatedAt` | 01 任务列表 |
| `task-details.json` | `tasks` 详情 + `human_actions` | `taskId`、`stage`、`status`、`deliveryStatus`、`missing[]`、`decisions[]`、`recheck` | 02 工作台 |
| `features.json` | `FeatureRecord` | `id`、`type`、`label`、`requirement`、`sourceRef` | 02 特征分析节点 |
| `route-operations.json` | `RouteRevision.operations` | `code`、`name`、`type`、`basis`、`featureRefs[]`、`sequence` | 02 候选路线 / 复核 |
| `operation-details.json` | `OperationDetail` | `code`、`device`、`tool`、`fixture`、`parameters`、`steps[]`、`inspectionItems[]` | 02 工序与工步 |
| `parameter-suggestions.json` | `RequiredAction` / `ProcessParameter` | `key`、`title`、`operation`、`kind`、`suggestedValue`、`basis`、`choices[]` | 02 参数与检验 |
| `workflows.json` | `workflows` | `id`、`name`、`code`、`partType`、`publishedVersion`、`draftVersion`、`nodeCount`、`maintainer` | 03 工作流管理 |
| `workflow-versions.json` | `workflow_versions` | `workflowId`、`version`、`status`、`nodeCount`、`createdBy`、`createdAt` | 03 / 04 |
| `workflow-nodes.json` | `NodeDefinition` | `key`、`label`、`executor`、`viewKey`、`inputRefs[]`、`toolIds[]`、`skillIds[]`、`allowedCatalogs[]`、`outputSchema`、`transitions[]`、`confirmPoint` | 04 工作流编排 |
| `knowledge.json` | `knowledge_entries` | `id`、`title`、`table`、`scope`、`scene`、`source`、`status`、`content`、`conditions{}`、`effectiveFrom`、`effectiveTo`、`caseType`、`counterExample`、`replacedBy`、`refs[]`、`usedCount` | 05 知识库 |
| `knowledge-reviews.json` | `knowledge_reviews` | `id`、`title`、`scope`、`taskId`、`nodeKey`、`submittedBy`、`status`、`content`、`similar`、`conflicts[]`、`cfDecision`、`memo` | 06 知识审核 |
| `rules.json` | `rules` | `id`、`title`、`ruleType`、`scope`、`scene`、`partType`、`requirementLevel`、`condition`、`sourceClause`、`excerpt`、`order{}` | 07 规则库 |
| `resources.json` | `resources` | `id`、`name`、`kind`、`spec`、`capability`、`capabilities{}`、`compatibility`、`status` | 08 工艺资源库 |
| `blanks.json` | `blanks`（毛坯库） | `id`、`type`、`grade`、`spec`、`weight`、`radialAllowance`、`faceAllowance`、`supply`、`supplier`、`status` | 14 工艺基础数据 |
| `cutting-params.json` | `cutting_params`（参数矩阵） | `id`、`grade`、`hardness`、`tool`、`operation`、`vc`、`feed`、`ap`、`coolant`、`source`、`version`、`effectiveFrom`、`effectiveTo`、`status` | 14 工艺基础数据 |
| `time-quotas.json` | `time_quotas`（工时定额） | `id`、`operation`、`sizeBand`、`clampTimes`、`unitMinutes`、`setupMinutes`、`standard`、`version`、`effectiveFrom`、`status` | 14 工艺基础数据 |
| `feature-capabilities.json` | `feature_capabilities`（精度能力） | `id`、`feature`、`toleranceGrade`、`roughness`、`methods`、`allowance`、`limit`、`status` | 14 工艺基础数据 |
| `instances.json` | `process_instances`（工艺实例） | `id`、`sourceTask`、`part`、`material`、`scene`、`opCount`、`totalHours`、`credibility`、`route[]`、`deviations[]`、`actualHours`、`firstPassYield`、`refs[]` | 13 工艺实例库 |
| `cad-model.json` | `cad_model` + `cad_parse_job` + `cad_feature` + `face-map` | `model{}`（文件名、SHA-256、单位、包围盒、体积、`revision`、`artifactSetId`、`mappingMode`）、`stages[]`（解析阶段与耗时）、`faces[]`（`id`、`type`、`params`、`feature`）、`features[]`（`geometry[]`、`requirements[]`、`source`、`recognitionStatus`、`confidence`、`evidence`、`review`）、`diagnostics[]` | 15 三维模型解析 |
| `machining-features.json` | `machining_feature` + `machining_plan` + `machining_pending` | `plan[]`（`geo`、`code`、`defVersion`、`defStatus`、`roles[]`（`role`/`required`/`faces`/`source`）、`verdict`、`note`）、`instances[]`（`id`、`code`、`defVersion`、`roleBindings[]`、`params[]`（`name`/`value`/`unit`/`source`）、`status`）、`pending[]`（`kind`、`missing[]`、`candidates[]`） | 15 三维模型解析 · 加工特征生成 |
| `feature-library.json` | `feature_definition` + `feature_hit` + `feature_unbound` | `definitions[]`（`code`、`name`、`family`、`status`、`version`、`owner`、`roles[]`（`name`/`surface`/`required`/`multi`）、`conditions[]`、`outputs[]`（`name`/`unit`/`source`）、`recognition`（`auto` / `manual`）、`samples{positive,negative}`、`changelog`）、`hits[]`（`featureId`、`code`、`coverage.pct`、`missingRoles[]`、`verdict`、`note`）、`unbound[]` | 16 加工特征库 |
| `algorithm-settings.json` | `algorithm_settings` | `margin[]`、`check[]`、`quota[]`、`validators[]`，每项含 `key`、`name`、`value`、`range`、`basis`、`status` | 12 系统管理 · 算法与阈值 |
| `tools.json` | `tool_configs` | `id`、`name`、`kind`、`endpoint`、`inputSchema`、`outputSchema`、`refNodes[]` | 09 工具管理 |
| `skills.json` | `skill_configs` | `id`、`name`、`purpose`、`inputRequirement`、`outputFormat`、`refNodes[]` | 10 技能管理 |
| `scenes.json` | `scenes` | `id`、`code`、`name`、`status`、`description`、`workflowIds[]`、`validators[]` | 11 工艺场景 |
| `part-types.json` | `part_types` | `id`、`code`、`name`、`status`、`workflowIds[]` | 11 工艺场景 |
| `users.json` | `users` | `id`、`name`、`account`、`role`、`scope`、`status` | 12 系统管理 |
| `settings.json` | 角色权限、接口连接、字段映射 | `roles[]`、`permissionMatrix[]`、`connections[]`、`fieldMappings[]` | 12 系统管理 |

## 约定

- 状态值使用文档 5.1 的枚举：任务 `QUEUED`/`RUNNING`/`WAITING_INPUT`/`WAITING_ROUTE_REVIEW`/`WAITING_FINAL_CONFIRMATION`/`FAILED`/`COMPLETED`；发送 `NOT_SENT`/`SENDING`/`SENT`/`FAILED`/`UNKNOWN`；版本 `DRAFT`/`PUBLISHED`。
- 时间在演示数据中用 `MM-DD HH:mm` 便于阅读；正式接口按文档使用带时区的 ISO 8601。
- ID 统一使用字符串，资源编号与工具 / 技能 ID 保持可读。
- 所有数值、参数、条款均为模拟内容，不作为车间工艺依据。

## 加载方式

`loader.js` 提供 `loadData(['tasks', 'knowledge'])`，按文件名请求并缓存，返回驼峰命名：

```js
const d = await loadData(['tasks', 'task-details']);
d.tasks;        // tasks.json
d.taskDetails;  // task-details.json
```

页面通过 `fetch` 读取，浏览器在 `file://` 下会拦截，因此需用本地静态服务打开（见 `demo/pages/本地预览.cmd`）。

## 后端对接建议

| 演示 | 建议接口 |
|---|---|
| `loadData(['tasks'])` | `GET /api/v1/tasks` |
| `task-details` + `features` + `route-operations` + `operation-details` | `GET /api/v1/tasks/:id`、`GET /api/v1/tasks/:id/nodes/:nodeKey` |
| `knowledge` / `rules` / `resources` | 各库 `GET` 列表接口，返回分页 `items` + `total` |
| `blanks` / `cutting-params` / `time-quotas` / `feature-capabilities` | `GET /api/v1/master-data/:kind`，`kind` 取 `blanks` / `cutting-params` / `time-quotas` / `feature-capabilities`；写操作改为新增版本记录 |
| `instances` | `GET /api/v1/instances`，只读；实例在任务发送成功后由服务端写入快照 |
| `algorithm-settings` | `GET /api/v1/admin/algorithm-settings`，按 `margin` / `check` / `quota` / `validators` 分组返回 |
| `machining-features` | `POST /api/v1/tasks/:taskId/machining-features/generate`（返回计划，不落库）、`GET /api/v1/tasks/:taskId/machining-features`、`PATCH …/machining-features/:id`（确认 / 驳回 / 改定义）、`POST …/machining-features/roles:bind` |
| `feature-library` | `GET /api/v1/feature-definitions`、`GET /api/v1/feature-definitions/:code`、`POST /api/v1/feature-definitions`、`POST /api/v1/feature-definitions/:code/publish`；解析核对走 `GET /api/v1/cad/jobs/:jobId/feature-hits` |
| `cad-model` | `GET /api/v1/tasks/:taskId/cad-preview`、`GET /api/v1/cad/jobs/:jobId`、`GET /api/v1/cad/models/:modelId/artifacts/:artifactSetId/manifest`；面与特征按 `features.json` 契约返回，空值保持 `null` |
| `workflow-nodes` | `GET /api/v1/workflow-versions/:id` |
| `settings` | `GET /api/v1/admin/roles`、`/admin/mappings/:key`、`/admin/connections/:key` |

前端切换时把 `loadData` 替换为对应请求即可，页面渲染逻辑无需改动；列表接口接入后补分页参数与空态处理。
