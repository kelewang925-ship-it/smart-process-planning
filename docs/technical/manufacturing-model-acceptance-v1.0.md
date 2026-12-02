# 统一零件制造数据包验收记录

日期 2026-12-02。开发起点为 `main` 的 `4a946ca`，工作区在 MDM-00 检查时干净。实现落在项目的 Node 本地业务接口。 Java/MySQL 接入留待后续迁移。

## MDM-00 现状与来源映射

| 输入和证据 | 现有生产者 | 制造模型中的位置和限制 |
| --- | --- | --- |
| STEP 原件和 CATPart 转换结果 | `localCadAnalysis`、已有转换器、Python/OCP | `source` 记录原件、STEP、解析器和作业。原件、转换 STEP、GLB、`result.json` 分别校验 SHA-256 |
| CATIA 识别文件夹 | `recognitionFolder` | 验证并保存原始文件和校验清单，保留 manifest、原生特征、轮廓、PMI 和技术要求。外部特征编号保留为 `sourceFeatureIds`，没有本地几何映射的条目保持待关联 |
| OCP 几何、基本形状、特征库和审核结果 | `result.json`、`review.json`、`manufacturingFeatures` | 保留特征编码、参数、面角色、子特征、几何摘要和覆盖情况。拓扑、空腔、轮廓和 PMI 通过作业引用追溯。复合特征的已确认子项保留供查询，加工入口使用 `machiningRoot` |
| STEP 原生语义、标注图形、图形语义候选 | `step_pmi.py`、图形 PMI 工作流 | 原生结构化数据成为待核候选。图形候选通过 `result.pmi.manufacturingCandidates` 进入审核，按作业、STEP 哈希和标注 ID 关联。相同名称只作为显示信息 |
| 制造要求人工审核 | `cadRequirements`、`cadResultSnapshot` | 分开保存原文、规范类型、候选、确认值和审计历史。审核绑定来源、规则版本、候选和关联目标。旧确认缺少证据签名时，进入 V2 前重新核对 |
| 档案发布和工艺任务 | `localCadResults`、`localTasks`、`localAgentRoutes` | 使用既有事务与档案版本。工艺任务冻结独立输入，推理读取输入摘要并记录输入 ID、哈希、工作流与目录版本 |

A092 识别包的 manifest 声明技术要求数量为 0，配套文件中实际恢复 7 条零件级要求。模型保留两项计数并记录 `PACKAGE_REQUIREMENT_COUNT_MISMATCH`。本次复用 Python 和图形 PMI 的现有产物，候选接线留给 GPMI 专项。

## 接口与版本

- `POST /cad-analysis/jobs/{jobId}/save-result` 沿用 `expectedRevision`，可提交 `draft: true` 保存尚待审核的制造数据。生产档案内容位于 `payload.manufacturingModel`。档案内容与模型分别哈希，档案版本首尾均保留。
- `GET /cad-results/{id}` 保留原 CAD 预览字段，V2 同时返回完整性、作用范围和结构化制造值。V1 档案仍可查看。将历史档案用于新工艺任务前须复核原作业并保存 V2。
- `POST /cad-results/{id}/publish` 重复调用返回原绑定任务。发布校验制造数据、原始证据和档案哈希，任务绑定与档案发布一起写入现有事务。
- 第一节点提交补录值后冻结输入。也可用 `POST /tasks/{id}/planning-input` 提交 `expectedRevision` 和 `conditions`。条件支持材料和依据、毛坯类型/尺寸/余量和依据、批量、生产类型、设备范围及方法约束。相同条件和主数据内容复用已有输入版本。
- `GET /tasks/{id}/planning-input` 返回最新精简视图。追加 `/{inputId}` 可读指定历史输入。完整 V1 快照保存在现有任务详情事务中，查询接口保留业务事实、证据 ID 和目录哈希。
- 本阶段默认按保守门禁处理明确的尺寸、公差、粗糙度、基准及零件级制造要求。无关联的必核要求、冲突和非法引用阻断发布及候选推理。材料可在任务中依据技术文件补录。毛坯和生产批量未知时保留空值及候选假设。三库版本未验证时，正式锁定和下发均由服务端阻断。
- 真实 CAD 任务缺少绑定或证据损坏时返回明确错误。现有演示任务显示演示标记，演示入口接受 JSON 示例文件。

## MDM-01～MDM-09 验收

| ID | 结果 |
| --- | --- |
| MDM-01 | 提交两个 JSON Schema，分别对应 ManufacturingModel V2 和 ProcessPlanningInput V1。运行时另外校验跨字段值域、证据归属和引用 |
| MDM-02 | A092、A095 的 STEP 与 A092 的 CATIA 识别文件夹均通过真实解析和档案存档。CATPart 转换元数据由自动化对照验证，实际转换见下方环境限制 |
| MDM-03 | 制造要求保留原文、候选、确认值和人工依据。测试覆盖零值、负偏差、H/h、角度单位及无符号或单位的粗糙度 |
| MDM-04 | 测试覆盖按证据归属关联候选、保留同名独立标注、跨特征要求、基准顺序、复合项去重、来源或规则变化使确认失效 |
| MDM-05 | 校验草稿、系统必核、无效引用、未核冲突和解释后不适用。真实识别包原件被修改时拒绝验证 |
| MDM-06 | 测试重复保存/发布、失败时无孤立任务、V1 读取、显式保存 V2 和新旧版本隔离 |
| MDM-07 | 测试两个任务、不同特征、同名跨账号拒绝访问、过期 revision、各版哈希、绑定缺失、篡改和冻结后传入推理网关。网关使用 SSE 对照服务 |
| MDM-08 | 增量更新既有档案页、制造要求审核、工作台和本地接口。复杂结构化要求通过 JSON 字段录入，粗糙度有量值表单，来源候选可选取后确认 |
| MDM-09 | 真实样件、自动化对照和剩余验证见下方 |

## 真实样件和复现

| 输入 | OCP 几何面 | 加工特征候选 | STEP PMI | 制造要求 |
| --- | ---: | ---: | ---: | ---: |
| A092-0003 原始 STEP | 213 | 37 | 38 | 38 |
| A092-0003 CATIA 识别文件夹 | 213 | 37 | 0 | 47 |
| A095-0007 原始 STEP | 216 | 31 | 27 | 27 |

三个样件由仓库原件走实际上传、Python/OCP 解析及档案保存。输出保留来源哈希与本地作业引用，包含 `.archive.json`、`.model.json` 和 `.input.json`。样件中保留未审核状态，输入为草稿，确认事实列表为空。样件生成器使用隔离的本地副本，输出至 Git 忽略的 `backend/target/manufacturing-model-samples/<run-id>`。

```powershell
node frontend/tests/manufacturing-real-samples.mjs (Resolve-Path backend/target/cad-venv/Scripts/python.exe).Path
```

## 回归结果

- Node 25.9.0、Python 3.12、OCP 7.9.3.1。
- 前端 Vitest 20 个文件 63 项通过。首次高并发运行的既有任务列表测试超时，设定两个 worker 后通过。
- 前端 ESLint 通过。Vite 构建通过，仍有产物大小提示。
- Playwright 7 项现有浏览器回归通过，使用本机缓存 Chrome 和模拟 API。
- Python PMI 测试运行 18 项，16 项通过，2 项因测试指定样件在当前检出中未找到而跳过。
- 真实样件输出的 3 份制造模型及 3 份推理草稿均通过 Schema 字段、类型和引用校验。
- 实际 CATPart 进入转换后返回 `CATIA_SESSION_UNAVAILABLE`，此环境下无法确认 CATPart 与 STEP 的保留率。

## 后续验证与开发

1. 在可用的已授权 CATIA V5 会话或独立转换器上完成同源 CATPart / STEP 验证。
2. 由工艺员对照 A092 原始设计证据核对具体尺寸、形位和粗糙度，再用正式接入的图形 PMI 候选重跑。项目的 OCR 和投影测试以及本次候选对照均保留各自的验收范围。
3. 接入通过验证的知识、规则和资源版本。确定厂内必核规则、正式就绪条件和审批后，再开放正式工艺锁定和下发。
4. 扩充跨来源映射及更多空间关系。当前模型保存复合包含和已证实的空腔连通关系，只有完整面集能唯一对应到加工特征时才将空腔关系纳入确认事实。
5. 生产验收补做 CAD 档案与任务页面的真实人工贯通和真实推理网关联调。复杂公差框、基准目标、处理工艺的专用录入控件仍可增量细化。

