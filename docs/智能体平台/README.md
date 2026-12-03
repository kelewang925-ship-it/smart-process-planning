# 智能体平台技能与工具交付目录

总体设计：[智能体平台技能、工具及权限控制设计方案](智能体平台技能、工具及权限控制设计方案.md)。

当前交付：16 份 SKILL.md（智能录入 7、解析助手 9），58 个逻辑工具契约（公共 14、智能录入专用 9、解析助手 35），技能清单、接口映射/发布说明及安全验收用例。
设计契约默认禁用。试用实现和厂内平台只读审查记录见 [实施记录](实施记录/01-智能体平台现状审查报告.md)，多文件技能草案见 [platform-admin 技能目录](../../platform-admin/skills/README.md)。启用与身份委托待厂内联调，工艺推理路径沿用原配置。

## PMI识别助手配置

在本地业务模式下，进入「系统管理 → 智能体配置 → 智能体定义」，编辑「PMI识别助手」，填写「上游智能体定义 ID（definitionId）」并启用。运行时复用现有开发网关。须有一条已启用且填写 ID 的开发或测试环境 `PMI_RECOGNITION` 配置。服务端的 `CAD_PMI_APPROVED_AGENT_TARGET` 须与已批准处理制造信息的 `AGENT_DEV_PROXY_TARGET` 相同，才能转发真实 PMI 文字证据。

在「三维模型解析」选中加工特征，从「制造要求与关联标注」查看原标注、候选和确认值。新作业自动优先识别至多 8 条与加工特征关联的图形标注。已有作业和超出批次的标注可使用「识别关联标注」或「识别此标注」。按原图核对、确认作用范围和结构化值后，保存 CAD 档案时会将确认值和证据写入制造数据包。

旧版 STEP 曲线标注可在本地投影。配置 `CAD_PMI_OCR_WEIGHTS` 指向已解压的 PaddleOCR 模型根目录。OCR 与 CAD 使用不同环境时，以 `CAD_PMI_OCR_PYTHON` 指定安装了 OCR 和投影依赖的 Python，缺省使用 CAD Python。依赖、权重目录结构和来源见 [图形 PMI 投影与识别阶段验收](../technical/图形PMI投影与识别阶段验收.md)。

智能体收到当前标注的类别和文字证据，返回引用的证据 ID 和原文。服务校验原文一致性，结构化候选由程序规则生成。无文字证据、OCR 不可用、网关失败或字段不完整的标注保留为待核记录，原始标注可继续查看。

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
