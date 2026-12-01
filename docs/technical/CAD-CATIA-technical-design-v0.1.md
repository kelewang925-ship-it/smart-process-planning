# 智能工艺系统 CATIA 解析模块技术设计

> 版本 V0.1 · 2026-12-01 · 原生 CATPart 直传设计草案

## 1. 首期范围

工艺员直接上传 CATIA V5 的 `.CATPart`，在现有工艺编制工作台的 `analyze_features` 节点查看三维模型和加工特征，补录并确认后进入候选路线生成。首期验证单零件、单有效闭合实体。仓库中的 CATIA ZIP 识别包本轮暂停接入，测试基准使用 `piston_rod_samples` 和有图纸或人工核对记录的原生 CATIA 零件。

用户上传的文件为 `.CATPart`。服务端内部可把它转换为 STEP，再复用 [STEP + OCCT 技术设计](CAD-STEP-OCCT-technical-design-v1.0.md) 的精确几何、特征识别、GLB 和面映射能力。装配 `.CATProduct`、多实体及纯曲面件在首期返回明确的范围提示。

P0 输入同时覆盖 `.CATPart`、`.step` 和 `.stp`。开发机未安装 CATIA 时，用 STEP 验证 OCCT 和三维查看，用取得的原生文件和获准使用的转换器验证 CATPart 支路。 [CATIA 技术路线与样件讨论](https://chatgpt.com/share/6b0e572e-1230-83e8-b7ab-1f252cb0519e)

## 2. 活塞杆样件和测试顺序

[活塞杆样件目录](../../piston_rod_samples/README.md) 有 5 个 CadQuery / OCCT 生成的合成零件。每个子目录有 `model.step` 与 `expected-features.json`。后者是建模时记录的特征和尺寸基准。`validation-report.json` 记录了 5 个 STEP 的有效性、单实体、体积、包围盒，以及 30 项通过的实体内外点检查。

| 样件 | 主要结构 | 应验收的能力 |
|---|---|---|
| P02 径向孔 | Ø8 径向通孔、Ø6 径向盲孔、Ø10 轴向盲孔 | 首个样件。区分通孔和盲孔，核对孔径、轴向和深度。 |
| P01 扁位 | 台阶外圆、两侧扁位、环槽和倒角 | 核对外圆、平面及回转槽。 |
| P03 整体单耳 | 耳孔、平面和圆弧轮廓 | 核对非回转端部的孔与轮廓。 |
| P04 整体叉耳 | 开口槽与双耳同轴孔 | 核对断续同轴孔和多面关联。 |
| P05 复合件 | 圆端键槽、径向通孔、油孔与轴向深孔相交 | 核对复合几何。油孔应识别为相交通道或留待确认。 |

当前目录只有 STEP。Windows CATIA V5 可手动打开 `P02_radial_holes/model.step`，确认其为 `PartDocument`，再另存为 `model.CATPart`。批量生成可在 CATIA 的宏工具运行 [convert_to_CATPart.CATScript](../../piston_rod_samples/convert_to_CATPart.CATScript)，输入样件目录的绝对路径，脚本会跳过已有的 CATPart。该脚本仅完成样件制备，其 CATIA 运行结果需现场验证。

从 STEP 另存的 CATPart 用于验证文件直传、打开与转换、几何识别和三维交互。原生特征树、材料、公差、粗糙度和 PMI 的读取能力，另用在 CATIA 中实际建模并添加相关信息的样件验收。

## 3. 读取引擎和解析链路

```text
先制备测试文件      STEP → Windows CATIA V5 另存 → 测试 CATPart
系统解析           CATPart 上传 → 读取或转换适配器 → 中间 STEP → OCCT → 三维与特征 → 审核
用于比对           原始 STEP + 预期特征 JSON + 几何校验报告
```

| 路径 | 设计 |
|---|---|
| CATIA V5 转换节点 | 若已有获准使用的厂内 CATIA V5 环境，优先作为 POC。适配器用独立工作目录打开 CATPart，导出 STEP，返回诊断和实际输出文件。先验证单件打开、导出、关闭及失败恢复，再验证授权下的无人值守运行、并发和重复执行。 [Dassault CATIA V5 与 CAA 安装说明](https://www.3ds.com/support/documentation/resource-library/installation-catia-v5-and-caa-api) |
| 商用 CATIA V5 读取 SDK | 在目标服务平台读取 CATPart，产出 OCCT 可接收的精确 B-Rep 或 STEP。若使用 B-Rep 直连，增加对应的几何输入适配器。用同一批样件比较精度、受支持 CATIA 版本、许可、离线部署及 PMI 保真度，再确定生产选型。 [CAD Exchanger CATIA 转 BREP](https://cadexchanger.com/catia-to-brep/) · [HOOPS Exchange CATIA V5 Reader](https://docs.techsoft3d.com/hoops/exchange/start/format/catia_v5_reader.html) |

Spring Boot 负责文件存储、访问控制、异步调度和审核。读取适配器仅接收任务输入文件的受控引用及配置，输出内容类型、引擎及版本、规范化单位、中间文件哈希与诊断。采用 STEP 转换时，OCCT 使用 `STEPCAFControl_Reader` 导入中间 STEP，检查实体有效性，在修复完成后分配面编号，再生成精确几何、特征、GLB 和面映射。原始 CATPart 与中间 STEP 分别存档。 [OCCT STEP Translator](https://occt3d.com/dev/doc/overview/html/occt_user_guides__step.html)

作业依次经过 `QUEUED → READING_CATPART → IMPORTING_GEOMETRY → RECOGNIZING → MESHING → VALIDATING`。无法打开的 CATPart、引擎或许可不可用、转换超时、无有效单实体分别返回可区分的错误。解析进程在内网受限账户中运行，限制资源和超时，任务文件和产物继承访问权限。作业全部校验后发布同一版本的产物。

## 4. 特征、三维与人工审核

- 识别规则在 B-Rep 上计算外圆、平面、通孔和盲孔，后续用槽、叉耳及相交孔扩展回归。`expected-features.json` 用于验收，业务结果由解析引擎生成。
- `geometry.json`、`features.json`、`model.glb`、`face-map.json` 和产物清单共用 `modelRevision + artifactSetId`。每个可选面使用同版本的 `faceId`，通过模型拾取与特征列表双向高亮，并支持手工选面补录。
- 几何尺寸、文件标注及人工修订分别保留来源。空缺的 PMI 和制造要求显示待补录。面关联尚未验证时可展示特征证据和只读模型，映射不合格的产物无法进入首节点确认。
- 确认写入不可变审核快照，后续路线节点使用该快照。重试分配独立产物版本，旧任务回包按 `runId` 拦截，旧版人工面关联须重新确认。

## 5. 现有系统接入

### 工作台内的三维预览

第一版交付设在「文件解析与特征分析」节点内。任务创建后，工艺员在节点内上传 CATPart，页面查询任务绑定的预览作业，成功后加载 GLB。开放 STEP 作为直接输入，便于用活塞杆样件独立验证 OCCT 和 Three.js。上传和解析结果只用于 CAD 预览，本次接入范围为模型、拓扑面选择和几何网格统计。

| 预览接口 | 返回或处理内容 |
|---|---|
| `GET /api/v1/tasks/{taskId}/cad-preview` | 当前任务的作业、阶段、文件名、可用输入格式、模型统计和错误。 |
| `POST /api/v1/tasks/{taskId}/cad-preview` | 接收 `multipart` 文件，仅允许当前节点的任务操作人提交。返回作业状态。 |
| `GET /api/v1/tasks/{taskId}/cad-preview/{jobId}/model` | 鉴权后读取当前成功版本的二进制 GLB。 |

工作台现有本地业务服务负责校验任务权限，执行独立的 Node 子进程处理 STEP。首版使用 OCCT 的 WebAssembly 构建，按 B-Rep 面的三角形范围生成具名 GLB 网格，Three.js 通过拾取显示同版本面 ID。当前预览仅验证单零件网格输出，闭合实体有效性、精确尺寸、加工特征识别、PMI 和审核快照由完整解析链路提供。 [OCCT WebAssembly 导入接口](https://github.com/kovacsv/occt-import-js)

CATPart 适配器可配置 Windows CATIA V5 专用会话，或通过 `CAD_CATPART_CONVERTER` 调用内网部署的独立转换程序。统一调用契约为 `程序 输入CATPart绝对路径 输出STEP绝对路径`，由适配器对接选定供应商工具。优先验证 AP242 导出和 PMI 保留情况，实际 STEP 协议由转换引擎和导出配置决定。

### 完整解析与审核业务契约

继续通过 `POST /api/v1/files` 上传并以 `fileId` 调用 `POST /api/v1/tasks`。在正式后端增加 CATPart 存储和解析调度，在任务创建表单开放 CATPart，首节点继续通过 `GET /api/v1/tasks/{taskId}/nodes/{nodeKey}` 返回 `features`、`missing`，并增加模型、作业、产物版本与能力状态。当前正式前端的 Vite 样例模式依赖文件元数据和样例结果，真实解析通过 Java 服务验证。 [任务上传](../../frontend/src/features/tasks/TaskList.jsx) · [样例任务接口](../../frontend/src/api/localTasks.js)

| 接口 | 职责 |
|---|---|
| `GET /api/v1/cad/jobs/{jobId}` | 返回解析阶段、状态和错误。 |
| `GET /api/v1/cad/models/{modelId}/artifacts/{artifactSetId}/manifest` 和 `…/files/{type}` | 读取指定版本的清单与受控模型文件。 |
| `POST /api/v1/tasks/{taskId}/nodes/{nodeKey}/retry` | 校验任务状态和修订号，创建新的解析作业。 |
| `POST /api/v1/tasks/{taskId}/nodes/{nodeKey}/actions` | 校验 `runId`、`expectedRevision`、`artifactSetId`、权限和必要字段，事务内保存审核快照并推进节点。 |

## 6. POC 通过条件

1. **P02 文件直传。** 从 P02 的 STEP 另存得到 CATPart，再把 CATPart 作为实际输入提交适配器。输出原文件与中间文件哈希、CATIA 或 SDK 版本、单位、包围盒和有效实体数，记录与原 STEP 的差异。P02 的基准为长 160 mm、1 个闭合实体，盲孔中心线深度分别为 12 mm 和 40 mm。 [P02 预期特征](../../piston_rod_samples/P02_radial_holes/expected-features.json)
2. **几何与三维回归。** P02 通过后处理其余四个样件。对照各自的预期特征、体积和包围盒，尺寸误差阈值在测试前确认。记录误识别、漏识别和需人工确认的结果。声明可选的三维面必须全部有唯一有效映射，验证孔壁拾取、反向高亮和人工补录。
3. **原生语义和业务闭环。** 加入带参数化特征和 PMI 的 CATIA 原建模样件，核对转换前后实际保留的设计与制造信息。在现有工作台验证上传、失败重试、审核快照和候选路线的版本一致性。另测无效文件、不支持的模型、引擎不可用和越权读取。

当前确认 5 个合成 STEP 及其基准齐备。仓库内没有可直接上传的 `.CATPart`，当前执行环境的常见安装路径、COM 注册和进程检查也未发现 CATIA V5。首轮实际直传需要能运行 CATIA V5 的环境制备 P02，或取得可直接使用的 `.CATPart` 并接入可用的读取引擎。
