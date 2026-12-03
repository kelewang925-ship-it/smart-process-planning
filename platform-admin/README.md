# 智能平台管理工具

这是可复制到其他项目的本地 stdio MCP 服务。它可以查询智能体、读取和更新技能目录，以及按动态 MCP 服务查询和更新 JS 工具定义。

## 1. 接入

需要 Node.js 20 或更高版本。在本目录执行以下命令。

```powershell
npm ci
Copy-Item -LiteralPath config/example.json -Destination config/local.json
```

将 `config/local.json` 的 `baseUrl` 改成平台管理 API 的源地址（协议、主机和端口）。使用默认配置时，可在本目录创建 `.token.local`，直接填入一行 Token 并保存为 UTF-8。该文件已加入 Git 忽略规则。如果 MCP 客户端进程设置了 `PLATFORM_ADMIN_TOKEN`，优先使用环境变量。

本项目的 API 地址为 `http://ai-hub.xianxtw.cn/api`，本地配置填写 `"baseUrl": "http://ai-hub.xianxtw.cn"`，管理客户端会补齐 `/api/…` 路径。管理员令牌只从本地文件或进程环境读取。使用厂内可信网络访问此 HTTP 地址。

如需使用其他配置文件，可通过 `PLATFORM_ADMIN_CONFIG` 指定其绝对路径，并通过 `PLATFORM_ADMIN_TOKEN` 提供该配置的凭据。配置中的相对目录以配置文件所在目录为起点。

在 MCP 客户端添加一个 stdio 服务。以下是采用 `mcpServers` 格式的配置示例。移动工具目录后更新入口路径。

```json
{
  "mcpServers": {
    "platform_admin": {
      "command": "node",
      "args": ["D:/projectCode/smart-process-planning/platform-admin/src/server.mjs"]
    }
  }
}
```

连接后调用 `get_platform_admin_status({})`，确认已配置凭据，再用智能体列表查询验证连接。复制到其他项目时保留源码、配置示例、锁文件和说明。各项目独立填写本地配置、设置凭据并安装依赖。

### 为目标项目设置可维护范围

默认配置允许查询，技能和工具写入范围为空。先查询实时 ID，再编辑本地配置中的两个字段。以下是可合并进本地配置的示例，名称和 ID 按目标项目替换。

```json
{
  "allowedAgentIds": ["replace-with-agent-id"],
  "toolScopes": {
    "process-tools": {
      "names": ["process174_get_process_features"],
      "prefixes": []
    }
  }
}
```

`allowedAgentIds` 用于技能上传和删除。`toolScopes` 以真实动态服务 ID 为键，`names` 是精确工具名，`prefixes` 匹配该服务内的工具名前缀。精确名称适用于只维护少量工具的项目。工具原文导出也使用该服务范围，因为脚本可能含有运行配置。备份和导出默认写入本目录的 `.local/`，本地配置、凭据和私有导出应留在使用方。

## 2. 查询智能体列表

1. 调用 `list_platform_agents({"page":1,"size":1000,"sort":"created_at|desc"})`。省略 `mode` 时查询全部类型。
2. 如果返回 `nextPage`，使用同样的 `size` 和筛选条件继续查询。确认各页 `total` 一致、ID 无重复、累计记录数等于 `total`。
3. 按显示名称查找目标，并记录真实 `id`。技能与工作区能力要求目标类型为 `harness`。
4. 用 `list_platform_agent_skills({"agentId":"<真实ID>"})` 查看技能目录。需要文件树时调用 `list_platform_agent_workspace_files`，再将原始相对路径传给 `get_platform_agent_workspace_file`。

## 3. 更新智能体技能

平台通过删除并重建整个目录更新技能。即使只改一个文件，也需要准备完整的新文件集。

智能工艺系统的技能草案位于 [skills](skills/README.md)。每个技能有一个根 `SKILL.md` 和若干按需读取的 Markdown 文件。主文件按智能体列出单个共享 MCP 服务中实际获准的工具，上传时同时包含它引用的相对路径。技能文件中的清单仅指导模型选择工具，执行端仍需验证智能体范围、当前操作人及业务数据权限。

1. 从技能列表取得真实 `dirName`。它与展示名 `name` 可以不同。
2. 调用 `export_platform_agent_skill`，传入 `agentId` 和 `dirName`，取得本地 `sourceDir` 和 `expectedSnapshotSha256`。导出包含原始文本及目录内相对路径。
3. 在本地整理完整新目录。保留其余文件和引用，核对根 `SKILL.md` 的 front matter 中 `name` 与计划上传的技能名一致。上传接收 UTF-8 文本文件，最多 1000 个文件和 20 MiB 正文。
4. 传入 `agentId`、`dirName` 和导出时的 `expectedSnapshotSha256`，调用 `delete_platform_agent_skill`。工具会重新读取旧原文、核对指纹、保存私有备份，随后请求删除。确认 `status: "deleted"` 和 `verified: true` 后再上传。
5. 调用 `upload_platform_agent_skill`，传入 `agentId`、`name`、`description`、`dirName` 和完整 `files` 数组。每项为 `{"name":"目录内相对路径","content":"完整文本"}`。对于新技能，直接准备完整文件集并调用此上传入口。
6. 检查上传结果的 `verified: true`，再在目标智能体的新会话中验证技能加载。

删除与上传是两个请求。遇到超时或状态不明，先回查当前目录并查看私有操作记录。旧目录已删除且新内容未写入时，使用备份中的元数据和 `files` 准备恢复上传。

## 4. 更新智能体使用的 MCP 工具

工具定义归属动态 MCP 服务。先在平台查看该智能体绑定的服务，再用真实服务 ID 定位工具。一个共享服务的定义变更可能影响绑定它的其他智能体。

1. 用 `list_platform_mcp_servers({})` 查询服务，然后用 `list_platform_mcp_tools({"serverId":"<动态服务ID>"})` 查询定义。若返回 `nextPage`，继续到清单完整。
2. 按名称和真实 `id` 定位工具。用 `export_platform_mcp_tool` 传入 `serverId`、`id`、`name`，取得原 JS、Schema 文件和完整定义指纹。
3. 在配置的 `workspaceDir` 下编辑 JS 和 Schema，保留顶层 `main` 函数入口。将完整 JSON Schema **对象**传入 `parameters`，将实际 JS 文件路径传入 `scriptPath`。修改说明或 Schema 时，也要提供拟保留的完整脚本。
4. 调用 `update_platform_mcp_tool`，传入 `serverId`、`id`、原 `name`、`description`、`parameters`、`scriptPath` 和导出的 `expectedDefinitionSha256`。工具会备份旧定义，按原 ID 更新并回读。新增时使用 `create_platform_mcp_tool`，省略 ID 和旧指纹。
5. 检查 `verified: true`，然后在平台上独立核验服务绑定、运行工具发现和实际调用。服务绑定和启停通过平台管理界面完成。

接口沿用当前平台的 `/api/ai-define/mcp/servers` 和 `/api/ai-define/mcp/dynamic/{serverId}/tools`。旧的全局工具定义接口已从本包移除。

## 5. 文件与验证

- `src/` 存放 MCP 入口、智能体技能维护、服务内工具维护和私有备份逻辑。
- `config/example.json` 是跨项目配置模板。
- `tests/` 含本地 HTTP 模拟和 stdio 接入测试。执行 `npm test`，测试使用模拟平台。
