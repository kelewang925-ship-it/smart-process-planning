# 智能工艺系统页面 Demo

## 预览

从仓库根目录运行以下命令，然后打开浏览器。

```powershell
python -m http.server 8123 --bind 127.0.0.1
```

从[统一演示索引](http://127.0.0.1:8123/demo/pages/index.html)按正式路由选择页面。也可以从 [Codex 任务列表](http://127.0.0.1:8123/demo/codex/tasks.html)进入这套原型，使用顶栏切换工艺员和维护人员。各页面通过 HTTP 读取对应目录的 JSON 样表。

在同一标签页内，新增、审批、修改和流程推进等操作通过会话存储跨页保留。点击「重置演示」恢复初始样表。文件上传、工具试跑、智能体响应以及外部发送采用模拟过程。

## 正式路由与 Demo 文件

| 正式路由 | 正式入口 | 索引中的演示 | Codex 原型 |
| --- | --- | --- | --- |
| `/tasks` | 侧边栏 · 智能工艺任务 | [任务列表](../pages/01-智能工艺任务.html) | [任务列表](tasks.html) |
| `/workbench` → `/tasks/:taskId` | 侧边栏 · 工艺编制工作台，或从任务列表打开 | [工艺编制工作台](../pages/02-工艺编制工作台.html) | [工艺编制工作台](task-detail.html?id=GC-2026-004) |
| `/workflows` | 侧边栏 · 工作流管理 | [工作流管理](../pages/03-工作流管理.html) | [工作流管理](workflows.html) |
| `/workflows/:id/versions/:versionId` | 从工作流版本打开 | [工作流编排](../pages/04-工作流编排.html) | [工作流编排](workflow-editor.html) |
| `/knowledge` | 侧边栏 · 知识库 | [知识库三栏工作区](../pages/05-知识库.html) | [早期知识库](knowledge.html) |
| `/knowledge-reviews` | 侧边栏 · 知识审核 | [知识审核](../pages/06-知识审核.html) | [知识审核](knowledge-reviews.html) |
| `/rules` | 侧边栏 · 规则库 | [规则库三栏工作区](../pages/07-规则库.html) | [早期规则库](rules.html) |
| `/resources` | 侧边栏 · 工艺资源库 | [资源库三栏工作区](../pages/08-工艺资源库.html) | [早期工艺资源库](resources.html) |
| `/tools` | 侧边栏 · 工具管理 | [工具管理](../pages/09-工具管理.html) | [工具管理](tools.html) |
| `/skills` | 侧边栏 · 技能管理 | [技能管理](../pages/10-技能管理.html) | [技能管理](skills.html) |
| `/scenes` | 侧边栏 · 工艺场景 | [工艺场景](../pages/11-工艺场景.html) | [工艺场景](scenes.html) |
| `/settings` | 侧边栏 · 系统管理 | [系统管理](../pages/12-系统管理.html) | [系统管理](settings.html) |
| `/settings/agents` | 系统管理 → 智能体配置 | [智能体配置](agent-settings.html) | [智能体配置](agent-settings.html) |

各 HTML 共享 `demo.css` 与 `demo.js`，具体页面逻辑位于 `pages/`。页面布局和交互验收见 [UI 规范](UI规范.md)。

## JSON 表与接口参考

`data/` 每个 JSON 文件是一个记录数组。记录采用字符串 `id`，跨表标识采用 `*Id` 或 `*Ids`，枚举用代码，日期用 ISO 8601。下面列出主要关联和可对应的服务接口。字段样例直接以 JSON 为准，其中数组可以在正式设计中按查询和约束需要继续拆分。

| 数据域 | 样表及关联 | 接口参考 |
| --- | --- | --- |
| 基础数据 | `part_types`、`scenes`、`users.roleId → roles.id`、`files.uploadedBy → users.id` | `GET /auth/me`、`POST /files`、零件类型与场景选项、用户与角色管理 |
| 工艺任务 | `tasks` 关联零件类型、场景、文件、创建人和工作流版本。 `node_runs.taskId → tasks.id`，`human_actions.runId → node_runs.id`，`task_chat_messages` 通过 `taskId` 和可空 `nodeKey` 区分主会话和节点演示消息 | `GET/POST /tasks`、`GET /tasks/:id`、`GET /tasks/:id/nodes/:nodeKey`、`POST /tasks/:id/nodes/:nodeKey/actions` |
| 工艺产物与发送 | `features` 关联任务及源文件。 `route_revisions.taskId → tasks.id`，`operations.routeRevisionId → route_revisions.id`，`process_snapshots` 关联确认人、路线与工序，`integration_deliveries.snapshotId → process_snapshots.id` | `POST /tasks/:id/route/review`、工艺修改预览与提交、`POST /tasks/:id/finalize`、`GET/POST /tasks/:id/deliveries` |
| 工作流 | `workflows.partTypeId → part_types.id`，`workflow_versions.workflowId → workflows.id`，节点按 `workflowVersionId + nodeKey` 定位，可引用工具和技能 | `GET/POST /workflows`、`POST /workflows/:id/versions`、`GET/PATCH /workflow-versions/:id`、发布与试跑 |
| 知识与审核 | `knowledge_entries` 关联 `knowledge_categories`，个人记录关联用户，场景级记录关联场景。 `knowledge_reviews.knowledgeEntryId → knowledge_entries.id` | `GET/POST /knowledge`、共享申请、`GET /knowledge-reviews`、审核决定 |
| 规则、资源及录入 | `rules` 关联场景和零件类型，`resources` 通过 `resource_compatibilities` 维护配套。 `data_schemas.table` 给出三个库的录入目标及必填字段，`resource_import_samples` 提供台账导入输入样例 | `GET/POST /rules`、`GET/POST /resources`、`GET /catalog/schemas`、录入草稿及资源导入 |
| 系统配置 | `tools`、`skills`、`connections`、`field_mappings`、`agent_configs.connectionId → connections.id`、`agent_intake_bindings.agentConfigId → agent_configs.id` | 工具及技能配置、试跑及引用查询、连接及字段映射、`/admin/agents`、`/admin/agent-intake` |

这些样表刻画页面所需的字段与关联。建表及接口实现时，以 [前后端开发文档](../../docs/智能工艺系统前后端开发文档.md) 的权限、状态、修订与幂等约定为准，厂内字段、工艺依据及接收回执再与真实样件和接口核对。
