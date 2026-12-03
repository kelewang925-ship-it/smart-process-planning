# 智能工艺系统技能目录

| 智能体 | 入口 | 平台发布状态 |
| --- | --- | --- |
| 智能录入 | [catalog-business-tools](catalog-business-tools/SKILL.md) | 待核对共享 MCP 服务和旧技能 |
| 解析助手 | [cad-analysis-tools](cad-analysis-tools/SKILL.md) | 待核对共享 MCP 服务和旧技能 |

两份技能各有一个根 `SKILL.md` 和按需读取的 Markdown 文件。根文件列出开发模式中的精确工具名和用途。开发工具由工艺系统进程执行。上传目标为共享服务 `process-tools`（智能工艺服务），当前回读 0 项工具。发布前用 `list_platform_agent_skills` 和 `list_platform_mcp_tools` 核对目标智能体与注册名称，并验证运行时的最终用户身份和业务授权链路。

新增技能时，通过 `upload_platform_agent_skill` 提交完整文件集。以智能录入为例，`files` 包含 `SKILL.md` 和 `references/workflow.md`，`name` 和 `dirName` 都使用 `catalog-business-tools`。更新旧技能时先通过 `export_platform_agent_skill` 私有导出和核对指纹，按照管理说明合并旧内容、准备恢复文件并回读。

共享服务中可能出现两个智能体都不应调用的工具。授权清单应分别维护，服务端按智能体和登录用户校验。配置或发布过程参见 [platform-admin 使用说明](../README.md)。
