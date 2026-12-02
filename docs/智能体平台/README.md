# 智能体平台技能与工具交付目录

总体设计：[智能体平台技能、工具及权限控制设计方案](智能体平台技能、工具及权限控制设计方案.md)。

当前交付：16 份 SKILL.md（智能录入 7、解析助手 9），58 个逻辑工具契约（公共 14、智能录入专用 9、解析助手 35），技能清单、接口映射/发布说明及安全验收用例。
本目录为设计态，不是线上配置快照或已执行结果。工具全部默认禁用，实际 JS main、服务地址、身份委托及真实业务接口待联调后补齐，第三个工艺推理智能体不变。

## 技能目录
- [智能录入 / library-navigation](技能定义/智能录入/library-navigation/SKILL.md)
- [智能录入 / knowledge-maintenance](技能定义/智能录入/knowledge-maintenance/SKILL.md)
- [智能录入 / rule-maintenance](技能定义/智能录入/rule-maintenance/SKILL.md)
- [智能录入 / resource-maintenance](技能定义/智能录入/resource-maintenance/SKILL.md)
- [智能录入 / data-validation](技能定义/智能录入/data-validation/SKILL.md)
- [智能录入 / batch-import](技能定义/智能录入/batch-import/SKILL.md)
- [智能录入 / change-control](技能定义/智能录入/change-control/SKILL.md)
- [解析助手 / model-analysis](技能定义/解析助手/model-analysis/SKILL.md)
- [解析助手 / geometry-analysis](技能定义/解析助手/geometry-analysis/SKILL.md)
- [解析助手 / feature-recognition](技能定义/解析助手/feature-recognition/SKILL.md)
- [解析助手 / pmi-analysis](技能定义/解析助手/pmi-analysis/SKILL.md)
- [解析助手 / feature-association](技能定义/解析助手/feature-association/SKILL.md)
- [解析助手 / parse-diagnosis](技能定义/解析助手/parse-diagnosis/SKILL.md)
- [解析助手 / unknown-feature-discovery](技能定义/解析助手/unknown-feature-discovery/SKILL.md)
- [解析助手 / manufacturing-data-integration](技能定义/解析助手/manufacturing-data-integration/SKILL.md)
- [解析助手 / parse-quality-check](技能定义/解析助手/parse-quality-check/SKILL.md)

## 工具与验收
- [技能清单](技能定义/技能清单.json)
- [公共工具定义](工具定义/公共工具定义.json)
- [智能录入工具定义](工具定义/智能录入工具定义.json)
- [解析助手工具定义](工具定义/解析助手工具定义.json)
- [接口映射与发布说明](工具定义/接口映射与发布说明.md)
- [工具及权限测试用例](测试与验收/工具及权限测试用例.md)

## 开发顺序
先核查真实平台 ID/工具和现有业务接口 → 验证用户授权转发、确认及网关 → 实现只读工具 → 安全验收 → 实现并逐步开放写入 → 根据真实工具名发布技能。实际平台使用现有 [platform-admin](../../platform-admin/README.md)；不得上传尚未实现的工具或覆盖现有配置。
