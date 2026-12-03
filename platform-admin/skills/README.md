# 智能工艺系统技能目录

| 智能体 | 当前线上技能主文件 | 业务工具接入草案 |
| --- | --- | --- |
| 智能录入 | [catalog-duplicate-search](catalog-duplicate-search/SKILL.md) | [catalog-business-tools](catalog-business-tools/SKILL.md) |
| 解析助手 | [cad-face-evidence](cad-face-evidence/SKILL.md) | [cad-analysis-tools](cad-analysis-tools/SKILL.md) |

两个现有线上目录已原位更新，回读指纹和新会话验证见 [平台配置记录](../../docs/智能体平台/实施记录/09-智能体平台配置记录.md)。业务工具接入草案各有一个根 `SKILL.md` 和按需读取的 Markdown 文件。开发工具由工艺系统进程执行。上传目标为共享服务 `process-tools`（智能工艺服务），当前回读 0 项工具。发布前用 `list_platform_agent_skills` 和 `list_platform_mcp_tools` 核对目标智能体与注册名称，并验证运行时的最终用户身份和业务授权链路。

新增技能时，通过 `upload_platform_agent_skill` 提交完整文件集。以智能录入为例，`files` 包含 `SKILL.md` 和 `references/workflow.md`，`name` 和 `dirName` 都使用 `catalog-business-tools`。更新旧技能时先通过 `export_platform_agent_skill` 私有导出和核对指纹，按照管理说明合并旧内容、准备恢复文件并回读。

共享服务中可能出现两个智能体都不应调用的工具。授权清单应分别维护，服务端按智能体和登录用户校验。配置或发布过程参见 [platform-admin 使用说明](../README.md)。
