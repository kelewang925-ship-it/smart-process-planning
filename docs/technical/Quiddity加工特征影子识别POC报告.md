# Quiddity 加工特征影子识别 POC 报告

2026-12-11，Windows 本机 CPython 3.12.14。在隔离 venv 中校验官方 Windows wheel 的 SHA-256 并离线安装。CLI 返回 `quiddity 0.7.2`，Python 运行同版的 `recognise_with_evidence(bytes)`。固定源码为 `90e6de8495dfa133964d760f4755141647dfeac5`。适配器要求识别文档为 `recognition/6`，面证据为 `evidence/1`，用各自本地索引查询实体来源。上游 `verified` 是几何证据状态，上游信任契约还列明不完备及拒识场景。本系统保留工艺审核作为独立状态。

上游 `test_package.py` 和 `test_shared_analysis.py` 在同一 wheel 上实跑 **104 通过、1 跳过**。跳过项需要另设上游 NIST 语料目录。首轮发现 Windows 默认 pytest 临时目录权限问题，指定工作区临时目录后重跑。上游报告中的指标与本轮项目结果分开。

[固定版 README](https://github.com/pzfreo/quiddity/blob/v0.7.2/README.md) · [CLI](https://github.com/pzfreo/quiddity/blob/v0.7.2/docs/cli.md) · [Python](https://github.com/pzfreo/quiddity/blob/v0.7.2/docs/python.md) · [Schema](https://github.com/pzfreo/quiddity/tree/v0.7.2/schema) · [面证据](https://github.com/pzfreo/quiddity/blob/v0.7.2/docs/evidence.md) · [信任契约](https://github.com/pzfreo/quiddity/blob/v0.7.2/docs/recognition-trust.md) · [已知缺陷](https://github.com/pzfreo/quiddity/blob/v0.7.2/docs/known-defects.md) · [上游测试报告](https://github.com/pzfreo/quiddity/tree/v0.7.2/docs/benchmarks) · [许可](https://github.com/pzfreo/quiddity/blob/v0.7.2/LICENSE)

## 协议与样件

锁定版 0.7.2 读取 STEP，支持 `.stp` 和 `.step`。上游 CLI 也支持 gzip 压缩的 STEP。当前适配器接收同作业 `input.step` 及其摘要。CATPart 先由 CATIA 链路导出 STEP，Quiddity 不直接读取 CATPart。

| 样件来源 | 数量 | 结果 |
| --- | ---: | --- |
| 厂内当前 STEP，AP203 MIM LF | 5 | 3 件完成双引擎对照，共 319 个规范面。2 件在现有分析限时内未返回。 |
| A092 历史样件，AP203 MIM LF | 1 | 批测中 OCCT 返回 213 面，影子命中 25 秒超时并保留 OCCT。隔离进程单跑返回 157 条外部记录。两次结果分别登记。 |
| NIST 公开 STEP | 4 | AP203 MIM LF 1 件，AP242 3 件，均完成对照，共 587 面。 |
| 上游公开夹具 | 4 | AP214 3 件及 AP242 1 件，均完成对照，共 63 面。 |
| 本地合成 P02 | 1 | AP214，轴向和径向孔。10 个面通过每面 STEP 实体核对，6 条外部记录。 |

2026-12-14 补验厂内 A092 的 AP214 和 AP203 ed2。两份文件均独立通过输入摘要、Quiddity 文档来源、R5 计划与规范面一一映射核对。AP203 ed2 与历史文件摘要相同，AP214 为新增输入。两者均有 213 个精确映射面、157 条外部记录。本阶段 AP203 按实际 Edition 2 验收，无需单独补第一版。厂内提供 CATPart，AP203 与 AP214 为导出样件，旧包内 AP242 为代码生成的派生文件。详见[阶段报告](CAD双引擎V2重构阶段报告-S5.md)。

首轮 15 个输入中 12 个完成两侧比较。成功作业共 979 个规范面通过身份核对，并返回 738 条外部特征记录。差异统计为 85 条可比证据一致、15 条归属冲突、138 条影子独有、44 条现有独有、362 条语义未映射和 170 条不可比。这里计数的是首轮对照行。不同条目可能覆盖同一面，识别差异需要人工核查。参数、类型及歧义反例另由定向测试校验。上游输出的拒识、未解释面、参数及来源保留在本机原始报告。

代码审查后用同一批已保存的两侧原始证据重算差异，保留 85 条一致、15 条归属冲突、44 条现有独有和 362 条语义未映射，影子独有收敛为 137 条，不可比为 176 条。径向孔分类开始核对两条轴的位置，角色不完备与局部拒识保留独立状态。

## 重跑方式

```text
python backend/cad-analysis/measure_feature_fusion.py manifest.json <本地结果目录>
  --quiddity-python <隔离环境绝对路径> --definitions <已有特征定义快照>
```

输入是 JSON 数组，记录 `id`、`step`、`provenance`、可选 `partType` 和 `sha256`。批量结果可按候选编码、零件类型、来源和差异类别过滤。批量方式关闭显示网格生成和图形 PMI 补识别，使用同一 OCCT 加工识别入口。此轮比较使用仓库定义及 Python 兼容路径。原始报告、日志、输入摘要及样件留在本机 `backend/target/s5`。

可选 `groundTruth` 需声明相同 STEP 摘要 `stepSha256`、工艺员 `reviewedBy`、已完整标注的编码数组 `fullyAnnotatedCodes` 与实例数组 `instances`。每个实例提供 `code`、互异的规范面号数组 `faceIds` 和可选的毫米尺寸字典 `parametersMm`。同编码与同一面集合只能标注一次。只有在工艺员确认所有所列编码均无实例时才填写空数组。缺少实例字段的标注会被拒绝。没有人工真值的样件只统计覆盖、差异和一致性。

精确率、召回率与 F1 按特征编码和完整面集合一对一核对。面 IoU 先保留精确命中，再按同编码剩余实例的最大总 IoU 一对一分配，未匹配真值计零，按真值实例数取平均。尺寸平均绝对误差只使用唯一精确命中的可比参数。相同面组的自动确认次数超出真值数量时，超出部分计入错误自动确认。影子结果须成功且融合层、影子报告和原始文档三处来源摘要都与评分 STEP 一致，否则外部指标为 `null`。
