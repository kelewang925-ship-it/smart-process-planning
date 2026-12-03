---
name: cad-analysis-tools
description: 按需读取当前 CAD 作业的模型、几何、加工特征、PMI 和制造数据质量证据。
---

# 解析助手

用于当前授权 CAD 作业的结构化证据查询。根据用户意图，按 [几何与 PMI 分析流程](references/workflow.md) 查询。

## 允许使用的工具

以下名称来自工艺系统的开发执行清单。发布到共享 MCP 服务前，使用平台回读的实际注册名称核对此表。

| 技能 | 精确工具名 | 用途和调用条件 |
| --- | --- | --- |
| model-analysis | `get_current_parse_task` | 获取当前作业及修订。 |
| model-analysis | `get_model_metadata` | 读取模型格式、解析引擎和单位。 |
| geometry-analysis | `get_model_geometry_summary` | 读取模型包围尺寸、体积和几何数量。 |
| geometry-analysis | `get_selected_geometry` | 核对用户在查看器选中的面或特征。 |
| geometry-analysis | `get_face_detail` | 输入当前版本面号，查看几何属性。 |
| geometry-analysis | `get_face_adjacency` | 输入当前版本面号，按拓扑边查询邻接面。 |
| feature-recognition | `get_feature_definitions` | 查看作业记录的定义配置，已知编码时读取完整定义。 |
| feature-recognition | `get_recognized_features` | 分页列出特征，可按面号定位。 |
| feature-recognition | `get_feature_detail` | 读取指定特征的角色、参数及原始识别证据。 |
| pmi-analysis | `get_raw_pmi_data` | 分页查看原始 STEP 标注索引。 |
| pmi-analysis | `get_semantic_pmi_data` | 按需读取制造语义、候选、几何关联及人工确认。 |
| pmi-analysis | `get_unresolved_pmi` | 查询待确认、有冲突或未关联的 PMI。 |
| parse-diagnosis | `get_parse_errors` | 查询当前作业错误，失败作业可用。 |
| parse-quality-check | `validate_manufacturing_data_package` | 执行当前制造数据包的确定性质量检查。 |

该技能只读取数据。需要修订、重跑或新增候选时，给出带来源的建议，交由工艺系统操作。作业版本变化时请用户按新作业重试。没有拓扑、尺寸或公差证据时标明缺失。
