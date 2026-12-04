# 智能体技能与只读工具

每类智能体都有独立的 `SKILL.md` 和 CLI 入口。运行 `python agent/package_agents.py` 后，`backend/target/agent-packages/` 会生成三个技能 ZIP 和三个工具 TAR.GZ。每个 ZIP 含一层英文技能目录，每个工具包含可执行的 `bin/` 文件和相应的运行模块。工具需要 Node.js 20 或更高版本。

| 智能体 | 技能 ZIP | 工具 TAR.GZ | 使用的业务接口 |
| --- | --- | --- | --- |
| 解析助手 | `cad-face-evidence-skill.zip` | `cad-face-evidence.tar.gz` | `GET /api/v1/cad-analysis/jobs/{jobId}` |
| 工艺推理 | `process-planning-evidence-skill.zip` | `process-planning-evidence.tar.gz` | `GET /api/v1/tasks/{taskId}/planning-input[/{inputId}]` |
| 智能录入 | `catalog-duplicate-search-skill.zip` | `catalog-duplicate-search.tar.gz` | `GET /api/v1/catalog/{area}/agent-search?q=...` |

在平台中分别上传技能和 CLI 工具，绑定到对应智能体的测试定义。通过标准输入传入 JSON，工具在标准输出返回 `ok` 和 `data`，失败时返回 `ok: false`、`error` 和非零退出码。CLI 工具也接受第一个命令行参数为 JSON。

本机开发模式使用 `PROCESS_TOOLS_API_BASE` 指定服务地址，默认 `http://127.0.0.1:5174`，同时需要 `PROCESS_TOOLS_DEMO_ROLE` 指定演示账号。平台运行环境中的 `127.0.0.1` 指向平台所在机器，部署联调需使用运行环境能访问的 HTTPS 业务地址，并由运行环境提供 `PROCESS_TOOLS_ACCESS_TOKEN`。业务接口负责校验调用身份及作业、任务和库的访问权限。令牌通过环境变量配置。正式环境需核对网关是否已经实现表中的接口和会话身份传递。可访问个人记录的用户也只会通过智能录入工具收到非个人条目。

## PMI 识别助手

PMI 识别助手通过 `platform-admin` 发布技能，使用平台共享的 `process-tools` MCP 服务。技能正文、调用条件和数据契约在 [技能主文件](../platform-admin/skills/pmi-recognition/SKILL.md) 与 [PMI 识别数据接入](../platform-admin/skills/pmi-recognition/references/pmi-input-contract.md) 中维护。平台绑定和测试记录见 [PMI 识别助手首次发布](../docs/智能体平台/实施记录/09-智能体平台配置记录.md#pmi-识别助手首次发布)。

CAD 解析调用本地 OCR 的配置见 [图形 PMI 正常解析入口](../docs/technical/图形PMI投影与识别阶段验收.md#正常解析入口)。
