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
| `knowledge.json` | `knowledge_entries` | `id`、`title`、`table`、`scope`、`scene`、`source`、`status`、`content`、`refs[]`、`usedCount` | 05 知识库 |
| `knowledge-reviews.json` | `knowledge_reviews` | `id`、`title`、`scope`、`taskId`、`nodeKey`、`submittedBy`、`status`、`content`、`similar`、`memo` | 06 知识审核 |
| `rules.json` | `rules` | `id`、`title`、`scope`、`scene`、`partType`、`requirementLevel`、`condition`、`sourceClause`、`excerpt` | 07 规则库 |
| `resources.json` | `resources` | `id`、`name`、`kind`、`spec`、`capability`、`compatibility`、`status` | 08 工艺资源库 |
| `tools.json` | `tool_configs` | `id`、`name`、`kind`、`endpoint`、`inputSchema`、`outputSchema`、`refNodes[]` | 09 工具管理 |
| `skills.json` | `skill_configs` | `id`、`name`、`purpose`、`inputRequirement`、`outputFormat`、`refNodes[]` | 10 技能管理 |
| `scenes.json` | `scenes` | `id`、`code`、`name`、`status`、`description`、`workflowIds[]` | 11 工艺场景 |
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
| `workflow-nodes` | `GET /api/v1/workflow-versions/:id` |
| `settings` | `GET /api/v1/admin/roles`、`/admin/mappings/:key`、`/admin/connections/:key` |

前端切换时把 `loadData` 替换为对应请求即可，页面渲染逻辑无需改动；列表接口接入后补分页参数与空态处理。
