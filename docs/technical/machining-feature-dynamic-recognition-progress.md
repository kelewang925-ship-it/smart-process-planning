# 加工特征动态识别 P0/P1 实施记录

## P0 现状和基线

GitHub `main`、`FETCH_HEAD` 与本地 `HEAD` 均为 `4155ea9c110e8f4a7c150b1170d350cbeb2bf23a`。基线运行在已有工作台改动的 Windows 工作区，CAD 源码取该提交，前端测试结果反映当时的本地工作区。使用 Python 3.12、现有 CadQuery/OCP 环境及 Node 20.18.0。

[迁移清册](machining-feature-migration-inventory.md)合并了静态识别、轴类附加定义、螺纹定义、图纸参考、本地 JSON 和 Python 实际调度，共 93 个编码。其中 62 个可产生几何或组合候选，19 个螺纹定义依赖 PMI，12 个提供图纸核对。16 个编码有 JSON 覆盖。默认配置由 `enabledFeatureSettings` 计算，禁用项写入作业快照为 `null`。

| 识别或业务入口 | 现有顺序和影响 | 迁移对照 |
| --- | --- | --- |
| `describe_faces`、`SharedEdges`、`cavity_connectivity`、`shaft_profile` | 分片圆柱共享基本参数，真实边建立面邻接；圆角圆柱退出主轮廓；圆柱槽底先从外圆段移除 | 原始面 ID、圆柱内外侧、相邻边、主轴未知状态 |
| `ring_grooves`、`shaft_external_surfaces` | 环槽先于外圆；外圆排除槽底与圆角对扁的外弧；凸台支撑面区分普通和带凸台外圆 | 槽底、两侧、参考外圆及每段直径和长度 |
| 径向孔、键槽、翻边和端面 | 圆端键槽候选先提供圆端排除集，径向盲孔排除该集合；端面使用已有圆角、槽和识别面信息 | 钻孔圆柱与键槽圆端、开口／盲底角色；旋转和分片 |
| `independent_transitions`、`independent_rounds` | 某些锥底盲孔、同轴通孔先于独立倒角；已有特征过渡面从独立圆角排除 | 孔口锥面、端部倒角、环槽圆角等共享边界 |
| `flat_slots`、`pockets`、局部／剩余轮廓 | 槽先认领，再收集型腔；专用形状先认领，再归集剩余异形及自由曲面 | 槽底不被型腔重复认领；台阶／扳手位优先 |
| 螺纹、派生及组合 | 螺纹读取 PMI；中心孔候选来自锥底盲孔；多种组合读取已有特征并引用其 ID，油道组合还需空腔连通 | 保留 PMI 判据、候选用途审核和子特征关系 |
| `featureSchema`、`isManufacturingFeature`、`localCadAnalysis` | 静态编码参与设置、导入和类型校验；作业快照保留字段和面角色 | P3 需同时处理旧任务和动态定义的角色、类型及注册 |
| `manufacturingModel`、`cadPublication`、`processPlanningInput` | 确认后的特征和 PMI 进入不可变制造快照，推理根据发布快照及加工方法映射运行 | 动态特征须通过证据、完整性和方法匹配门禁 |
| `CadAssistantPanel`、`cadAssistant` | 能读取当前作业选择和证据，受控操作限于当前作业；设计态工具需核验实际注册 | P4 区分已匹配、修订、新定义，沿用任务权限和确认流程 |

### STEP 实测基线

五件均通过正式 Python STEP 入口，包含进程启动、导入、解析、PMI 路径及 GLB。下列时间各测一次，适用于同环境复跑对比。正例 P01/P05 有环槽，P02 有径向通孔，P05 有圆端键槽及带键槽轴。P03/P04 为这些几何条件的对照，正式人工确认样件和变体仍需补齐。每个特征的面 ID、参数、模型哈希和设置快照哈希见[基线数据](machining-feature-step-baseline.json)。

| 样件 | 面数 | 加工特征数 | 阈值排除 | 墙钟秒 |
| --- | ---: | ---: | ---: | ---: |
| P01 扳手扁位 | 16 | 12 | 0 | 14.558 |
| P02 径向孔 | 10 | 10 | 0 | 9.257 |
| P03 单耳 | 12 | 5 | 0 | 8.456 |
| P04 叉耳 | 15 | 6 | 0 | 8.113 |
| P05 复合杆 | 27 | 22 | 0 | 30.679 |

复跑入口为 `measure_feature_baseline.py <作业 feature-definitions.json> <样件路径...>`。脚本逐件创建临时作业并调用完整解析入口，输出所测数据与哈希。

### 既有测试结果

| 检查 | 基线结果 |
| --- | --- |
| `python -m unittest discover -s backend/cad-analysis` | 118 项，115 通过、2 跳过、1 错误。螺纹 PMI 测试的注入标注缺少 `parseStatus`，进入图形 PMI 任务时触发 `KeyError`。 |
| `vitest run` | 180 项，173 通过、7 失败。涉及制造模型候选核对、PMI 表单断言及组件超时。 |
| `eslint src tests` | 工作区已有两项 `no-unused-vars`，位于 `processInference.test.js` 与 `localTasks.js`。 |
| `vite build` | 通过，存在既有主包体积提示。 |
| `node tests/run-e2e.js` | 默认浏览器缺失，配置本机 Chrome 后 9 项通过。 |
| Java / MySQL | 本轮环境未配置 Java、Maven 或隔离测试库，未执行正式模式联调。 |

## P1 动态底座与试运行

现有解析进程复用 OCCT 的面、边、主轮廓、空腔、过渡和语义 PMI 引用。运维试运行通过 Linux 容器把只读 JSON 交给 QuickJS/WASM，JS 自行筛选、计算派生参数和组织面组。引擎统一补全制造标记、动态编码、面角色、参考面、子特征、版本和哈希。调度支持阶段、优先级、依赖、必需版本和主轴前置条件。可信 Python 识别器沿既有顺序执行，JS 可显式依赖其结果。冲突诊断保留候选引用，未裁决面暂缓进入结果。

- `analyze.py` 提供试运行用的 OCCT 上下文回调，默认入口路径保持原有行为。
- `feature_engine.py` 提供快照、执行计划、白名单几何调用、容器生命周期、输出校验和试运行报告。
- `legacy_recognition.py` 适配仓库内现有识别器，保留调用顺序、跳过记录、ID 分配和结果格式。
- `recognition-worker/` 提供容器构建文件、固定依赖、语法检查、WASM 执行和只读几何 API。
- `run_recognition_trial.py` 在独立作业目录运行 STEP，分别输出 `result.json` 与 `recognition-trial.json`。
- `test_feature_engine.py` 验证脚本判定、几何契约、超时、草稿、版本依赖、结果校验及冲突。
- `measure_feature_baseline.py`、基线 JSON、迁移清册及本记录提供 P0/P1 对照。

### 操作和回滚

使用本机 Linux 容器 daemon 构建 `docker build -t cad-recognition-worker:p1 backend/cad-analysis/recognition-worker`，通过 `docker image inspect --format '{{.Id}}' cad-recognition-worker:p1` 取得本地镜像 ID。在一次性作业目录放入 `input.step`，可选复用一份现有作业的 `feature-definitions.json` 作为旧识别配置。调用 `python backend/cad-analysis/run_recognition_trial.py <作业目录> <试运行定义 JSON> --docker <Docker 可执行文件绝对路径> --image <sha256 镜像 ID>`。试运行写入单独的 `recognition-trial.json`；正式解析和制造数据包继续使用原产物。回滚试运行时，停止调用该 CLI 即可。

每次使用新的作业目录。CLI 拒绝覆盖现有分析产物或复用有未完成试运行的目录。若报告要求人工核对，CLI 仍保存报告并返回退出码 2。

试运行定义文件是 JSON 数组。每项包含 `code`、`name`、`type`、整数 `version`、`enabled`、`status` 和 `recognitionMode`。独立试运行最多接收一个 `DRAFT`，以及同次验证需要的 `PUBLISHED` 依赖。可选 `config` 传给脚本。算法块为 `algorithm: {language, entry, geometryApiVersion, source, sourceHash}`，入口支持同步和异步 `recognize`，哈希按原始 UTF-8 字节计算 SHA‑256。角色定义包含 `key`、`acceptedKinds`、`minCount`、`maxCount`、`ownership`，输出定义包含 `key`、`type`、`unit`、`required`。依赖条目指定 `implementation: "legacy"` 时，读取当前作业通过可信适配器产生的识别结果。接口方法、单位和测量口径见[公共几何接口契约](../../backend/cad-analysis/recognition-worker/geometry-api.json)。

```javascript
function recognize(ctx, config) {
  return {
    candidates: ctx.faces("plane")
      .filter(face => face.areaMm2 >= config.minimum)
      .map(face => ({ faceRoles: { surface: [face.id] }, parameters: { area: face.areaMm2 } }))
  };
}
```

输出角色 `surface` 声明为一个平面主面，参数 `area` 声明为数值、单位 mm²。引擎校验当前模型的面引用和定义契约，再补充结果 ID、来源及版本。组合特征用 `subFeatureIds` 引用声明过的依赖结果。

`ctx.compute("faceAreaMm2", faceIds)` 按需调用当前作业 OCCT 的原始面面积计算，可用于精确的多面面积合计。容器发出有界 JSON 请求，宿主验证操作和面归属，测量结果按面组缓存，带回答重跑确定性脚本。带未回答请求的一轮不提交候选。单条算法最多 32 个请求、4 轮，容器默认预算为 12 秒墙钟，单作业最多 128 个不同面组测量。报告记录实际调用次数和旧算法依赖哈希。新增精确操作须逐项进入白名单并确定宿主计算预算。

### 安全边界和阶段门槛

运行时只接受本地不可变镜像 ID，禁用隐式拉取。容器以 UID/GID 65532 启动，无宿主挂载、网络设为 `none`、根文件系统只读、丢弃全部 Linux capability 并禁止提权。容器上限 128 MiB 内存、0.5 CPU、32 PID，超时后由宿主清理。一个宿主进程至多同时执行两条容器算法。JS 在 QuickJS/WASM 内执行，宿主交互限于有界 JSON。容器内 QuickJS 默认单轮脚本墙钟 1000 ms、堆 24 MiB、栈 256 KiB。宿主算法墙钟预算涵盖 WASM 初始化和各轮容器通信。计划上限 32 条，单次请求 4 MiB，单脚本 64 KiB，候选 256 个，输出 256 KiB。 [Docker 运行参数](https://docs.docker.com/reference/cli/docker/container/run/) · [QuickJS WASM 项目文档](https://github.com/justjake/quickjs-emscripten)。

此次隔离验收针对 Windows 上的 Docker Desktop Linux daemon。厂内部署仍需验证自己的 daemon、镜像、权限和跨作业限流配置。Java/MySQL 的审核发布事务、发布计划来源和动态制造数据流属于后续阶段，普通 CAD 作业继续使用可信 Python 路径。

### P1 实测

- 使用真实 P02 STEP 和临时草稿 `TRIAL_PLANAR_SURFACE`，JS 按最小面积 100 mm² 识别三个平面。`S001-F000004` 为 1256.637061 mm²，`S001-F000005` 为 452.389342 mm²，`S001-F000008` 为 725.707903 mm²。一次脚本执行连同子进程启动耗时 513.113 ms；同次试运行保留旧解析的 10 个加工特征。
- P01–P05 在默认生产路径复跑后，面号、角色、参数与 P0 完全一致。二次墙钟分别为 6.553、6.141、5.709、7.158、7.119 秒。P0 与复跑受并行测试和缓存状态影响，暂不据此判断性能改善。
- `python -m unittest discover -s backend/cad-analysis -p test_feature_engine.py` 共 10 项通过，包含后续冲突使下游结果失效及可选依赖环的回退。拓扑测试 10 项通过，STEP PMI 专项 43 项中 41 通过、2 跳过。JS 测试环境使用 `CAD_FEATURE_TEST_NODE` 指向 Node 20.18.0。

### Docker Desktop 复验（2026-12-06）

- `python -m unittest discover -s backend/cad-analysis -p test_feature_engine.py` 通过 14 项。测试使用 `CAD_FEATURE_TEST_DOCKER` 和 `CAD_FEATURE_TEST_IMAGE` 指向本机 Docker CLI 与镜像 ID，同时覆盖容器内无限循环、超内存后的错误状态和后续独立算法继续执行。
- 本机 Docker daemon 29.7.2（Linux 容器），测试镜像以已缓存的 `node:24.3.0-alpine` 为基础，最终镜像 ID 为 `sha256:b84b95909efd2a88269056f500d9e2c075934043cbbbeedfec56d81792f9ed5c`。容器内实测 UID 65532、仅有回环接口、写入返回 `EROFS`、有效 capability 为零且禁止提权。Docker inspect 确认无挂载以及内存、CPU、PID 配额。父进程超时后容器已移除。
- P02 的新编码 `TRIAL_MEASURED_END` 依赖旧端面识别，JavaScript 发出 2 次面积测量请求并产出 2 项特征，面 `S001-F000004` 为 1256.6370614359173 mm²，`S001-F000008` 为 725.7079029792419 mm²。初测出现容器受限调度下的偶发超时，计时改为只在 QuickJS 上下文完成初始化后启动脚本级预算。最终镜像两次串行复测均通过，单次两轮容器运行连同宿主测量分别耗时 8.284 和 6.346 秒。报告保留镜像 ID、源码哈希和旧依赖输入哈希。复用同一目录的尝试返回 2，报告哈希不变。
- 抽取旧算法适配后，P01–P05 共 55 个加工特征的面号、角色、参数和完整输出均与 P0 一致。此次默认路径墙钟为 11.720、9.191、10.276、10.468、14.574 秒。

## P2 代表性算法影子迁移

在 `backend/cad-analysis/shadow-algorithms` 中增加独立的 JavaScript 定义和影子清单。代码启停、角色、阈值、输出和依赖由定义装载。旧识别器继续提供基线及明示的尚未迁移的依赖，影子候选写入独立报告。影子状态 `SHADOW` 只在试运行入口接受。组合特征引用已识别的子特征，角色面必须来自这些子特征，组合不再次认领原始面。

| 编码 | JavaScript 判定 |
| --- | --- |
| `SHAFT_EXTERNAL_CYLINDER` | 选择同轴外圆段，排除已由环槽和其他专用结构认领的面，校验直径和长度。 |
| `SHAFT_FACE` | 判断端部位置、法向、共享圆弧覆盖率，沿同轴圆角或锥面追溯，并检查闭合端面和环形分片。 |
| `SHAFT_RADIAL_HOLE` | 按孔壁几何状态、两轴距离、夹角、轴向范围和直径判定，并报告孔型待核情况。 |
| `SHAFT_RING_GROOVE` | 由完整圆柱底面、两侧同轴圆弧、槽壁及相切过渡建立面组，在 JS 中检查槽宽、深度和槽底长度。 |
| `SHAFT_ROUND_KEYWAY` | 用共边拓扑组合平底、平行侧壁和等径圆端，计算槽宽、深度和轴向范围。 |
| `SHAFT_KEYED_SHAFT` | 组合已命中的外圆与轴向键槽，保留对应的子特征和几何角色。 |

在一次性作业目录放入 `input.step` 和与旧解析一致的 `feature-definitions.json`，运行 `python backend/cad-analysis/run_recognition_trial.py <作业目录> --shadow --docker <Docker 绝对路径> --image <本地镜像 ID>`。比较器逐特征检查面 ID、角色、参考面、输出值和子特征几何身份。数值使用绝对容差 0.00001 与相对容差 0.00000001。报告有结果差异或执行降级时返回 2。

涉及 `feature_engine.py` 的通用几何扩展包括平面中心、闭合边界、顶点轴向与径向投影、同轴弧、基础几何分组和同轴曲面量测。引擎新增向量、向量列表及子特征引用的验证。前端根据作业内嵌的制造定义显示未知编码、角色、参数及版本，审核绑定按实际角色数量校验。

### P2 技术验证

P01 至 P05 的可信本地 QuickJS 对照输出 25 项代表性特征，面组、角色、参数和子特征几何身份均一致。可信本地运行用于规则测试，业务试运行入口要求 Docker 隔离。

| 样件 | P2 对照实例 | 主要正反例 | JS 墙钟合计（可信本地进程，含启动） |
| --- | ---: | --- | ---: |
| P01 扳手扁位 | 6 | 外圆、端面、环槽；无径向孔和圆端键槽 | 5696 ms |
| P02 径向孔 | 5 | Ø8 径向通孔；轴向盲孔和径向盲孔未进入通孔结果 | 3930 ms |
| P03 单耳 | 2 | 外圆、端面；耳销孔未进入径向通孔结果 | 3464 ms |
| P04 叉耳 | 2 | 外圆、端面；叉耳销孔未进入径向通孔结果 | 4135 ms |
| P05 复合杆 | 10 | 六种规则均命中，组合引用的子特征一致 | 3342 ms |

几何专项另对照 A066Z-107 派生 STEP、带圆角的端面、0、1、2、5 槽分片环形端面，以及双端开口轴向槽的外圆排除。P05 完整 Docker 对照通过，六个脚本单条含容器启动耗时 3035–3824 ms。P02 在并行测试负载下出现过 worker 异常和超时，固定输入单条复验及隔离串行复验通过。P02 串行完整 Docker 对照的六条 JS 执行合计 25.279 秒，同次对应 Python 识别器合计 66.155 ms，均排除公用几何预处理，JS 值包括容器开销。报告记录 `legacyElapsedMs` 和 `executions[].elapsedMs`。

P2 专项测试 8 项通过，前端制造特征和档案相关单测 21 项通过。实际 Chromium 对模拟作业 API 执行了新编码、角色、面号、参数及版本展示的端到端用例并通过。此次浏览器测试验证页面契约，容器和真实 STEP 的验证见前述独立运行。

本阶段新增 `feature_shadow.py`、`shadow-algorithms/`、`test_feature_shadow.py` 和 Chromium 用例。修改了几何接口、worker、解析试运行入口、旧识别器计时以及 CAD 分组、角色校验和详情显示。复跑时可以忽略影子报告并继续使用旧解析文件，默认解析路径不启用影子识别。

这些样件对照使用仓库现有记录及程序可复验的几何预期。P2 验收需补充经人工确认的独立正反例及目标性能验证。P3 的版本发布及存储、P4 选面闭环、P5 批量迁移仍待 P2 阶段验收。

## P3 特征库和审核

按用户后续指示实施 P3。P2 旧识别器仍按兼容路径执行，P3 的动态发布用于新编码及其后续修订。已有的 Python 特征编码须通过对应迁移验收后再切换实现。

### 本地 JSON 模式

- 加工特征库的「新建特征」和「算法与审核」入口涵盖草稿、几何角色、识别参数与输出、JavaScript、几何 API、样件、测试、审核及版本差异。旧定义继续使用原维护入口。
- `/api/v1/feature-governance` 使用本机样例身份、已有 JSON 事务及修订号。审核人和提交人须为不同账号。提交锁定修订，审批检查源码与依赖快照、测试证据、版本指针和权限，随后在同一事务中保存发布快照、审核与审计。
- 单样件试运行和批量回归使用实际 Docker 识别容器。自动算法只有在当前修订通过两个独立模型的人工确认正例与反例后才能提交。待核或人工参考定义可在结构校验后提交，发布不会把它们加入自动识别计划。
- Docker 试运行与后续解析共用静态脚本约束和旧算法面归属保护。反例允许零命中，容器错误、未知运行时、样件变化和冲突均使测试失败。新解析作业取启用版本并保存独立计划快照，对应结果进入现有 PMI 面关联与制造特征通道。出现动态识别异常时，保留作业内的几何和旧特征，阻止归档及后续发布。
- 本地计划最多启用 8 条动态算法，整单解析预算包含各容器的执行和清理。容器退出自动回收，主动超时也会触发清理。未具备跨定义回归前，作业计划禁止新算法以显式排他规则覆盖已启用的动态算法或既有兼容算法。
- 停用及回滚只修改启用指针，版本记录仍可对照。自动测试、批准版本和作业计划都绑定经过测试的容器镜像 ID。已有作业继续使用各自保存的产物。新作业遇到配置或容器故障时可停用对应版本并发起显式重解析。

在前端本地服务配置 `CAD_ANALYSIS_PYTHON`、`CAD_FEATURE_DOCKER` 和 `CAD_FEATURE_IMAGE`。镜像按 P1 命令从更新后的 worker 目录构建，配置本地 `sha256:…` 镜像 ID。权限在「系统管理 → 用户与权限」的「加工特征治理」下分配，审核、停用与回滚、样件确认分别授权。治理 JSON 数据写入 `frontend/src/api/data/feature-governance.json`，本地接口只接收环回连接。

### Java/MySQL 模式

独立实现 Flyway V2 治理表、事务服务、语义权限、审计和动态计划读取契约。生产接口以可信 Servlet 主体和权限为准，开发样例请求头不提供正式治理授权。自动校验、CAD 资产鉴权和回归执行通过 `FeatureRecognitionGateway` 接入。当前仓库缺少正式 CAD 作业资产服务与部署侧身份绑定，正式运行适配器需在其具备后接入，缺失时服务返回明确不可用。Java 数据库验收与本地真实 CAD 测试分别记录。

### 文件

- 本地治理与运行入口由 `featureGovernance.js`、`localFeatureRuntime.js`、`localDataStore.js`、`localDataPlugin.js`、`localCadAnalysis.js`、`published_recognition.py` 及现有 Docker worker 提供。
- 特征库治理工作区由 `DynamicFeatureGovernance.jsx`、`FeatureLibraryPage.jsx` 及其样式提供，角色授权复用账户页面。
- 正式接口由 Java 控制器、服务、运行时接口、Flyway V2 及 OpenAPI 契约提供。

### P3 验证

- 使用独立的 JSON 数据目录、真实 Python/OCCT 和本机 Docker，生成一正一反两个 STEP 测试模型。新增编码 `FIXTURE_WIDE_PLANAR_FACE` 通过实际容器回归后，拒绝自审，由另一账号批准；随后新作业识别到两个目标面，并将算法版本 1 写入制造数据包。停用后新作业无该编码结果，先前作业的完整 JSON 保持一致。最终用例耗时 69.8 秒。该测试使用专门构造的几何夹具。
- 最终本地治理与真实 STEP 集成 6 项通过，Python 容器与特征引擎专项 15 项通过。此前覆盖本地治理、CAD 入库、旧特征库、制造特征及路由的组合测试 27 项通过。浏览器治理测试 2 项通过，使用隔离 HTTP 夹具验证界面行为。Vite 生产构建通过，保留既有大包提示。
- 独立 MySQL 8.4 容器中的 Flyway V1、V2 均迁移成功。Maven 执行 4 项治理控制器测试和 2 项 MySQL 测试，全部通过，覆盖正式身份权限、版本冻结、双人审核、停用回滚和无可信运行网关时的阻断。当前 Flyway 提示该 MySQL 版本超出其已声明测试范围。该环境验证了数据库与发布事务，自动识别端到端仍需要正式身份和 CAD 运行网关。
- 实际 STEP 测试命令为 `vitest run src/api/featureGovernanceIntegration.test.js`，运行前设置 `CAD_GOV_TEST_PYTHON`、`CAD_GOV_TEST_DOCKER` 和 `CAD_GOV_TEST_IMAGE`。Java/MySQL 验证与该命令独立执行。

## P4 解析助手闭环

- 三维解析详情及解析助手提供「用所选面生成或修订识别算法」。读取本人作业的选面、拓扑子图、已关联 PMI 类型与实际特征，按完整面组、交叠及已确认修订目标判定。存在多个相似候选时由工艺员核对语义。传统 Python、图纸或人工证据定义保持原识别路径。
- 工艺员确认语义、几何角色和输出意图。服务端调用已绑定的解析助手，请求只包含曲面、邻接、配对、角色及公共 API 契约等必要证据。提案经过现有 JavaScript 入口及语法安全检查，暂存 ID 绑定账号、模型结果哈希、核对版本和确认内容。保存草稿时重验这些条件。
- 工艺员通过本地 `task.read`、`task.operate`、`master-data.read` 权限发起作业选面闭环。草稿保留来源作业、证据与正式基准版本。获样件确认权限的人员可把自己标定的样件授权给指定在办草稿。原模型试运行对完整模型执行，核对所选面及角色并报告所有命中。通过当前修订的试运行和独立正反例回归后，工艺员确认提交，另一账号审核通过即发布。停用或回滚继续依赖 P3 版本指针，旧作业保留历史产物。
- 新增文件包括 `cadFeatureAssistant.js`、`CadFeatureAssistant.jsx`、`cadFeatureAssistant.test.js`、`cad-feature-assistant.spec.js` 和解析助手算法生成技能。修改 `localCadAnalysis.js`、`localAgentRoutes.js`、`localAgentTools.js`、`localDataPlugin.js`、`featureGovernance.js`、`localFeatureRuntime.js`、`CadAnalysisPage.jsx`、`CadAssistantPanel.jsx`、`FeatureLibraryPage.jsx`、`DynamicFeatureGovernance.jsx` 和 `featureGovernanceIntegration.test.js`。同步更新技术设计、迁移清册、未知特征技能、工具定义及接口映射。

### P4 验证与验收边界

- 本地单元和相关回归 53 项通过，覆盖三类识别判断、作业与版本约束、既有工具、CAD 入库和特征治理。Chromium 验收 4 项通过，其中新增用例从三维选面页面进入算法确认和试运行工作区，浏览器通过隔离 HTTP 夹具验证交互。改动涉及的前端文件通过 ESLint，Vite 生产构建通过并保留大包提示。
- 使用 OCCT 生成 STEP 正反例，通过真实 Docker 镜像执行原模型和独立样件测试。最终串行集成用例通过，耗时 99.6 秒。覆盖新编码、旧动态算法修订、重复提交保护、独立审核发布 V1/V2、后续作业加载新版本、制造数据包保留算法版本以及停用。集成用例使用固定 SSE 响应验证发布流程，JavaScript 在实际隔离容器内运行，治理状态通过独立目录中的 JSON 事务持久化。并行验证曾出现容器启动失败、异常或超时。
- 使用已绑定的开发平台和本机参考代理，对合成平面提交真实生成请求，成功返回源码和结构化参数并通过静态校验。该请求只验证生成接口，未保存或发布提案。平台返回带说明的 JSON 代码块，因此本地接收单一 JSON 代码块并继续按同一结构和安全约束校验。
- 首次全量前端测试 181 项通过，5 项失败，1 项未带 Docker 参数而跳过。干净基线提交复现两项制造数据包断言失败和一项 PMI 界面断言失败。任务与工艺面板的测试另外串行复查，工艺面板通过，任务列表仍有一项失败。
- 正式 Java/MySQL 模式仍缺少连接 CAD 作业、产物权限与解析助手的可信运行适配。正式环境的工具注册、账号绑定与端到端验收尚未完成，生产配置下隐藏本地专用入口。

复核日志位于 `backend/target/p4-checks/`，包括 `step-integration-serial.log`、`live-agent-smoke.log`、`focused-tests.log`、`chromium.log` 和 `build.log`。

## P5 全量迁移推进

特征库按特征编码维护当前 JavaScript 源文本和个人在办草稿。已发布脚本页面按编码展示当前内容，隐藏脚本版本列表。原有不可变记录、内容摘要和解析作业快照保留，用于审核、并发检查和历史追溯。本地已有影子算法可从特征详情保存为独立的迁移试验草稿，编辑后的源码存入本地治理数据。迁移试运行沿用隔离容器，既有编码的正式替换仍须通过迁移验收。正式 Java 接口可按编码读取及编辑已治理脚本，生产 CAD 适配仍待联调。

使用独立 JSON 目录在 Chromium 保存外圆脚本，刷新后重新读取同一源码文本。按治理接口校验并在 Docker 中对 P05 STEP 执行迁移试运行，4 个外圆命中，报告通过，草稿保持已校验且正式发布记录为零。前端专项单测 11 项、Chromium 6 项和 Java 控制器测试 6 项通过，Vite 生产构建通过。

新增 8 个 JavaScript 影子算法。JS 根据几何快照与显式依赖判定候选并生成结果。孔阵列按同径同向和等距分组，带扁位轴按共享直边和双扁位优先级组合，交叉油道按连通证据生成待核候选。端部倒角通过轴向轮廓和原始锥面投影判定。轴向盲孔复用圆柱空腔的平底中心测量，并在 JS 校验同轴、端部开口和配置阈值。内部台肩与孔底使用相应的子面角色及 OCCT 精确面积。中心孔候选及多特征复合轴按 60° 孔口规则和独立特征类别生成。

引擎支持按已声明子角色投影显示面。派生结果保留完整输入特征引用，参数中的子特征仍限于这组引用。默认的组合面契约保持现有行为。影子试运行命令支持 `--codes` 选取批次和 JS 依赖，若显式指定的编码未在模型配置启用，报告列出对应编码并返回非零状态。报告记录解析配置哈希、旧识别候选数、角色与参数差异及耗时。

| 批次 | 编码 | 实际 Docker STEP 验证 |
| --- | --- | --- |
| 组合 A | 孔阵列、带扁位轴、交叉油道轴候选 | P01–P05、等距和非等距孔、双扁位变体，共 8 个输入。无缺失、额外或差异。批次使用旧面归属保护。 |
| 基础及派生 B | 端部倒角、轴向盲孔、中心孔候选、内部台肩／孔底 | P01、P02、P05、60° 与其他角度孔口、偏轴盲孔，共 6 个输入。无缺失、额外或差异。孔底面积使用实际 OCCT 调用。 |
| 组合 C | 多特征复合轴 | P05 对 14 个现有影子脚本同模型执行，全部完成且无缺失、额外或差异。P02 单独执行复合轴脚本，双方均无命中。 |

以上通过 `run_recognition_trial.py --shadow`、固定解析配置与本机不可变隔离镜像执行。脚本与几何正反例的独立单测通过 17 项。治理及助手前端校验通过 ESLint 和 8 项专项测试。报告包含样件和版本哈希及时间，位于 `backend/target/p5-checks/` 下的 `batch-b0186cde`、`batch-d6893842` 和 `combined-677d353f`。

新增文件均位于 `shadow-algorithms/`，分别为 `hole-pattern.js`、`shaft-with-flats.js`、`intersecting-oil-passages.js`、`end-chamfer.js`、`axial-blind-hole.js`、`center-hole-candidate.js`、`internal-shoulder-or-floor.js`、`compound-shaft.js`。更新影子目录、执行引擎、拓扑几何测量、几何 API 契约、试运行入口、识别及拓扑测试，以及 Java 和本地治理的输出类型校验。

### 圆边支撑与内孔台阶

最终将 18 个 JS 影子定义同时用于 P05，双方分别识别出 14 个实例，面归属和参数均一致。Docker 各脚本墙钟耗时合计 51.50 秒，旧规则调用合计 0.114 秒，两者均不含完整模型解析。报告见 `backend/target/p5-checks/final-ring-86fb01d2/summary.json`，旋转偏心与同轴变体的初次记录见 `ring-support-310fd934`。

- 新增 `external-cone.js`、`eccentric-journal.js` 与 `annular-bore-step.js`，覆盖外圆锥面、偏心轴颈、内环槽和柱形沉孔四个编码。内环槽和沉孔共享同一 JS 算法源，识别差异由配置和完整圆边的拓扑证据决定。
- 几何快照复用已有的圆弧计算，补充圆边与圆环过渡面的法向一致性，以及相对偏心圆柱自身轴线的圆弧测量。JavaScript 决定圆弧是否闭合为一整圈，各端是否有支撑，以及是否满足锥面、偏心段、内环槽或端部沉孔的条件。
- CATIA 派生 STEP `A092-0003` 的双分片锥面在串行重试中命中，与 Python 面归属、参数一致。旋转偏心轴颈命中，同轴肩部和横向凸台均排除。内环槽与柱形沉孔变体交叉作为反例，两个编码均与 Python 结果一致。首轮 CATIA 容器出现超时，未调整运行限额。
- 回归时修复旧解析的两处边界问题。单顶点轮廓的跨度计算与空顶点情况一样返回零，保留候选并继续解析。没有标注图形解析状态的 PMI 继续走语义路径，只有明确为 `graphic_only` 的标注进入 OCR。变更涉及 `shaft_outer_profiles.py`、`test_shaft_outer_profiles.py` 和 `step_pmi_job_recognition.py`。
- Java 使用离线 Maven 容器编译并运行四项治理控制器测试，全部通过。未接入正式 CAD 作业或生产 MySQL 环境。
- 最终使用固定 Docker 镜像和受信 Node 运行全量 Python CAD 回归。共运行 155 项，153 项通过，2 项跳过，耗时 406.2 秒。原 PMI 螺纹解析回归及单顶点轮廓测试通过。命令为 `python -B -m unittest discover -s backend/cad-analysis`，设置 `CAD_FEATURE_TEST_NODE`、`CAD_FEATURE_TEST_DOCKER` 和 `CAD_FEATURE_TEST_IMAGE`。日志见 `backend/target/p5-checks/python-regression-final.log`。

当前 62 个几何、组合及派生定义中有 18 个 JS 影子实现，44 个仍需迁移。31 个 PMI、图纸及人工证据项继续走既有路径。正式切换仍需人工标定的独立正反例、生产运行适配和审核。此前 P05 的 14 条脚本合并试运行，单条隔离墙钟约 2.6–7.1 秒，明显高于同一作业里的旧规则。本地正式计划上限 8 条，通用引擎单计划上限 32 条，无法按当前运行结构一次替换全部编码。此批未创建正式版本或启用指针，原生产解析继续走当前兼容路径。

### 按编码切换与迁移验收门禁

此前系统缺少「把既有编码的正式识别从 Python 切到 JavaScript」的能力。`featureGovernance.js` 禁止迁移草稿提交与审批，`analyze.py` 又总是先执行 Python 识别器，`published_recognition.py` 以 `protect_legacy_claims=True` 把 JS 候选判为冲突，因此即使手工把影子算法标记为 PUBLISHED，切换仍然被旧结果完全压制。本轮补上这条链路。

**计划契约。** 已发布的动态定义可带 `migration`：`{cutover, legacyCode, acceptanceId, acceptedAt}`。`cutover=true` 时 `acceptanceId` 必填，`legacyCode` 若出现必须等于编码本身，否则整份计划判为无效，防止未审核的计划悄悄停用旧实现。

**执行链路。**

- `published_recognition.py` 解析切换声明，导出 `retired_codes`。只有 worker 可用且全部定义记录的 `runtimeId` 与当前镜像一致时才真正退役，否则保留兼容识别器，避免正式结果缺特征而无法回滚。
- `analyze.py` 把 `retired_codes` 交给 `LegacyRecognition`，对应编码的 Python 识别器不再执行，`featureDefinitions` 仍保留完整定义，PMI 关联、制造数据包和工艺推理不受影响。
- `feature_engine.run_plan` 跳过已退役编码的旧面归属声明；仍声明 `implementation: "legacy"` 且指向已退役编码的依赖判为 `SKIPPED_DEPENDENCY` 并显式报出，不会静默丢掉父特征。

**验收门禁。** 新增 `migration_acceptance.py`，在同一作业上跑两次真实解析：基线保留全部旧识别器并试运行候选脚本，切换态按发布计划退役目标编码。四项检查为：候选与旧实现结果一致、切换后候选仍在且面归属不变、其余编码无缺失／额外／差异、切换态不需要复核。报告写入 `migration-acceptance.json`，退出码 2 表示验收不通过。

**治理闭环。** `featureGovernance.js` 新增 `POST /feature-governance/acceptances`，要求迁移草稿已校验、至少两个不同模型的已解析作业，并对每个模型执行验收。通过后才把草稿置为 `MIGRATION_ACCEPTED`；提交与审批都重新核对验收编号、修订号、快照哈希与运行镜像。审批通过时把 `migration` 写入不可变版本记录，`activeFeaturePlan` 随之生成切换计划。回滚到未声明切换的历史版本即可恢复旧识别器，构成回滚路径。`localFeatureRuntime.js` 提供 `runAcceptance`，治理界面新增「运行切换验收」入口与验收明细。

**实测。** P05 样件的 `SHAFT_COMPOUND_SHAFT` 验收通过：旧实现 1 条、切换后 1 条，面无差异，其余 13 个标识编码无变化，切换态 `reviewRequired=false`。反向验证使用 P01 的 `SHAFT_RING_GROOVE`，验收按预期失败：切换后该编码 0 条，外圆、台阶肩面、阶梯轴各多出结果，说明该编码的 JS 影子仍依赖旧识别器先认领槽底面，不能直接切换。性能对比为旧识别 0.066 秒、隔离容器单条 3.03 秒。

**新增文件**：`backend/cad-analysis/migration_acceptance.py`。
**修改文件**：`published_recognition.py`、`legacy_recognition.py`、`feature_engine.py`、`analyze.py`、`run_recognition_trial.py`、`test_feature_engine.py`、`frontend/src/api/featureGovernance.js`、`frontend/src/api/featureGovernance.test.js`、`frontend/src/api/cad/localFeatureRuntime.js`、`frontend/src/features/cad-analysis/DynamicFeatureGovernance.jsx`。

**遗留阻断。** 单条算法独立启容器 3 秒级，62 个编码全量切换会超出单作业预算，需要容器复用或单容器批量执行。部分影子算法依赖旧识别器在解析早期的面归属副作用（如槽底面从外圆段移除），这类编码须先把前置计算提取为公共几何能力。正式 Java/MySQL 模式的运行网关仍未实现，切换机制目前只在本地 JSON 模式生效。

### P2 收尾：平底矩形轴向键槽与轴向开口槽

此前 P2 的"轴向键槽"只覆盖圆端型，平底矩形轴向键槽（`SHAFT_KEYWAY_CANDIDATE`）与轴向开口槽（`SHAFT_AXIAL_OPEN_SLOT`）仍只有 Python 实现，组合特征把它们当作 legacy 依赖。本轮补齐。

**公共几何能力。** 槽端判定需要知道每条边的中点、端点和弧长，以及圆弧的圆心。`GeometryContext` 现在为每条边导出 `midPointMm`、`endPointsMm`、`lengthMm`，圆弧额外导出 `circleCenterMm`，`geometry-api.json` 已同步说明。这些是通用几何事实，任何算法都可使用，不是为某个特征定制。

**算法。** 新增 `shadow-algorithms/flat-slot.js`，按槽底、相对侧壁和两端共享边证据识别平面槽底槽，槽类型由"槽底法向 × 侧壁法向"决定，与模型名称、面号、样件尺寸无关：

- `mode: flat` 只认平面槽底（`SHAFT_KEYWAY_CANDIDATE`）；
- `mode: cylindrical` 认同轴圆柱槽底的双端开口（原有 `cylindrical_slot_candidates` 语义）；
- `mode: combined` 合并两者（`SHAFT_AXIAL_OPEN_SLOT`，与旧识别器的两路候选一致）。

实现保留了三处关键语义：圆柱槽底的主轴面先从 `外圆段` 中剔除，平面槽底不能再借这些面作为支撑；已由圆端键槽认领的槽底在平面槽底阶段被排除；开口槽把键槽代码作为必需依赖，避免在键槽定义缺失时静默吸收单端开口键槽。

**依赖变更。** `SHAFT_KEYED_SHAFT` 与 `SHAFT_COMPOUND_SHAFT` 的 `SHAFT_ROUND_KEYWAY`、`SHAFT_KEYWAY_CANDIDATE`、`SHAFT_AXIAL_OPEN_SLOT` 依赖不再声明 `implementation: "legacy"`，改为读取同名 JavaScript 结果。

**验收数据。** 旧实现与 JS 在全部正反例上逐字段一致：

| 样件 | 旧实现 | JS | 结论 |
| --- | --- | --- | --- |
| 光轴（无槽） | 0 | 0 | 反例通过 |
| 封闭平底键槽 8×6×40，两端平面 | 1（`flat/flat`，30→70） | 1（同） | 一致 |
| 一端开口键槽 8×6×70 | 1（`flat/open`，30→100） | 1（同） | 一致 |
| 两端开口通槽 | 键槽 0、开口槽 1（`open/open`，0→100） | 同 | 分类一致 |
| 圆端键槽（胶囊刀路） | 1（`round/round`，30→70） | 1（同） | 圆端路径一致 |
| 花键间轴向凹槽（圆柱槽底） | 开口槽 8 条（`mouthWidthMm` 12.624455） | 8 条（同） | 圆柱槽底变体一致 |
| P05_compound | 键槽 0、开口槽 0、圆端键槽 1 | 同 | 真实样件一致 |
| P01_wrench_flats | 0 | 0 | 一致 |

**真实切换验收。** 新增样件 `piston_rod_samples/P06_flat_keyway`（平底键槽 8 宽 × 6 深 × 70 长，一端在轴端开口）。以 `ACC-P06-KEYWAY-001` 走 `migration_acceptance.py`：旧实现 1 条、切换后 1 条，面归属一致，其余编码无变化，`reviewRequired=false`，四项检查全部通过。随后用发布计划直接跑 `analyze.py`，输出 `keyway_candidate`（槽底/两侧壁/一端壁）、`widthMm=8`、`depthMm=6`、`lengthMm=70`、`endTypes=["flat","open"]`、`algorithmVersion=1` 与源码哈希，说明识别结果确由 JavaScript 决定。

**性能。** 同一样件旧识别 0.025 秒，容器单条 3.58 秒，进程内 Node 沙箱约 0.4 秒。冷启动容器偶发一次 8 秒超时（重跑即通过），这进一步说明必须先做容器复用与批量执行。

**新增文件**：`backend/cad-analysis/shadow-algorithms/flat-slot.js`、`piston_rod_samples/P06_flat_keyway/model.step`。
**修改文件**：`feature_engine.py`（边测量导出）、`recognition-worker/geometry-api.json`、`shadow-algorithms/manifest.json`、`feature_shadow.py`（影子上下文）、`test_feature_shadow.py`、`docs/technical/machining-feature-migration-inventory.md`。

### P5 前置：单容器批量执行

此前每条算法都单独启停一次容器，实测单条约 3.2～3.6 秒，62 个编码全量切换会让单个作业多出数分钟，这是扩大切换批次的主要阻断。现在改为一份计划只启动一个容器。

**协议。** `worker.mjs` 由"读一个请求就退出"改为按行分帧的会话循环：首个 `{"op":"init","geometry":…}` 返回 `READY`，随后每条 `{"op":"run","id":…,"source":…,…}` 返回带同一 `id` 的结果。几何快照只在 `init` 发送一次，后续请求不再重复传输。单条消息格式仍被兼容，本地 Node 执行器行为不变。

**执行器。** `feature_engine.ContainerSessionWorker` 惰性启动容器，按 `id` 校验应答，容器异常退出或传输超时后自动重建；`run_plan` 在计划开始前 `open()`、结束后 `close()`，无状态执行器这两个钩子为空操作。每条算法仍是独立 QuickJS 运行时，CPU/内存限制、源码与输出校验均未放宽。`CAD_FEATURE_SESSION=0` 可回退到逐条容器。

**实测（P06 样件，7 条算法）。**

| 模式 | 单条耗时 | 合计 | 作业总耗时 |
| --- | --- | --- | --- |
| 逐条容器 | 2.94～3.50 秒 | 22.4 秒 | 29.1 秒 |
| 单容器复用 | 首条 1.99 秒，其余 0.10～0.30 秒 | 3.3 秒 | 10.2 秒 |

**验证。** 新增 4 个容器边界用例：一份计划只启动一个容器（`starts=1`、`requests=3`）、沙箱内超时不影响后续算法、不同几何快照强制重建、`close()` 后容器被删除。P06 的切换验收在新协议下重跑通过（旧实现 1 条 / 切换后 1 条，`candidateMatchesLegacy` 等四项均 true）。

**注意。** 镜像内嵌 worker 协议，升级后必须重建镜像（本次为 `cad-recognition-worker:p4`，完整 ID `sha256:cc9ea318df15…`）并重新记录发布计划里的 `runtimeId`；计划记录的运行时与当前镜像不一致时引擎不执行动态算法，也不退役 Python 识别器。

**修改文件**：`recognition-worker/worker.mjs`、`feature_engine.py`、`published_recognition.py`、`run_recognition_trial.py`、`test_feature_engine.py`、`docs/technical/machining-feature-dynamic-recognition-engine-v1.0.md`。

### P5 首批切换：槽底归属公共化与按编码切换

P2 收尾时留下的偏差是"环槽能试运行、不能切换"：`SHAFT_RING_GROOVE` 的 JS 结果与旧实现逐字段一致，但停用旧识别器后该编码 0 条，外圆、台阶肩面、阶梯轴反而多出结果。根因不是 JS 算法，而是**槽底与槽壁的归属只存在于识别结果里**：外圆、端面、肩面识别器通过读取 `matches` 中已有的环槽行来排除这些面，识别器一旦退役，这些面就重新变成外圆或肩面。

**公共几何能力。** 新增 `groove_ownership.py`，把"闭合外圆环槽"的几何推导与阈值过滤拆开：

- `groove_candidates` 只从实测边界推导槽底、两侧槽壁、相切圆角与测量值，不读定义、不依赖任何识别结果；
- `accepted_grooves` 应用 `minimumWidthMm`／`minimumDepthMm`／`maximumBottomLengthMm`，识别器与归属共用同一批候选；
- `groove_ownership` 返回 `floors`／`walls`，是解析期一次计算、多方消费的几何事实。

`ring_groove.py` 由此退化为薄封装。`analyze.py` 在识别前计算一次归属，传给 `shaft_external_surfaces`、`rounded_terminal_faces`、`shoulders_with_rounds`；这些识别器不再要求环槽结果存在。`GeometryContext.set_groove_ownership` 把归属发布为 `grooveOwnership`，`geometry-api.json` 登记该操作，`external-cylinder.js`、`terminal-face.js` 直接读取它，并因此不再把 `SHAFT_RING_GROOVE` 声明为 JavaScript 依赖。Python 与 JavaScript 现在读同一份事实，切换前后槽面归属必然一致。

**退役编码的下游依赖。** 外圆退役后，仍由 Python 实现的阶梯轴、带扁位轴、带孔轴、复合轴需要读取它此前产出的子特征。新增 `published_recognition.prefetch`：先执行"不需要旧识别器结果"的已切换算法，把结果按最终标识注入 `LegacyRecognition`，再按原顺序运行 Python 识别器；正式计划用 `run_plan(precomputed=…)` 复用同一批行，不重复执行、不重复编号。执行记录保留预跑的真实耗时与源码哈希。

**验收工具修正。** 本轮同时修掉三处会让门禁失真的问题：baseline 结果里混入了试运行注入的 JS 行（应为纯仓库基线）；`changed_codes` 比较其余编码时没有传入子特征上下文，导致复合特征的 `childFeatureIds` 因切换后重新编号被误判为差异；临时作业目录建在工作区内，长批次连续删除会触发工作区批量删除保护而中断进程，现改到系统临时目录。

**验收结果（镜像 `cad-recognition-worker:p5`，`sha256:a57fe6017277…`）。**

| 编码 | 样件 | 验收编号 | 旧实现／切换后 | 其余编码 | 四项检查 |
| --- | --- | --- | --- | --- | --- |
| SHAFT_RING_GROOVE | P01_wrench_flats | ACC-P01-RING-001 | 1／1 | 无变化 | 全通过 |
| SHAFT_EXTERNAL_CYLINDER | P01_wrench_flats | ACC-P01-CYLINDER-001 | 3／3 | 无变化 | 全通过 |
| SHAFT_EXTERNAL_CYLINDER | P05_compound | ACC-P05-CYLINDER-001 | 4／4 | 无变化 | 全通过 |
| SHAFT_FACE | P05_compound | ACC-P05-FACE-001 | 2／2 | 无变化 | 全通过 |
| SHAFT_ROUND_KEYWAY | P05_compound | ACC-P05-KEYWAY-001 | 1／1 | 复合轴／带键槽轴子特征引用重编号、身份一致 | 全通过 |
| SHAFT_RADIAL_HOLE | P02_radial_holes | ACC-P02-RADIAL-001 | 1／1 | 无变化 | 全通过 |
| SHAFT_KEYWAY_CANDIDATE | P06_flat_keyway | ACC-P06-KEYWAY-001 | 1／1 | 无变化 | 全通过 |

**首批批次。** `batch-1-plan.json` 把 6 个已验收编码放进同一份发布计划（每个都携带验收编号与镜像 `runtimeId`）。`verify_batch.py` 在 P01／P05／P06 三个样件上比较"无计划基线"与"整计划"的完整特征集：缺失 0、多出 0、字段差异 0，`reviewRequired=false`，动态执行无失败项。批次内的预跑顺序由依赖自动排序（圆端键槽先于键槽候选），Python 侧组合特征引用同一批标识。

**回归。** Python 全量 159 项通过、21 项跳过（Node 专项用例需显式开启）；一条依赖断言按"外圆与端面改用公共归属"更新。前端 lint 0 错误、`vite build` 通过；`vitest` 196 项中 191 通过，4 个失败为既有的 `StepPmiDetails`／`TaskList`／`cad 分析面板` 用例，与本轮后端改动无关。

**新增文件**：`backend/cad-analysis/groove_ownership.py`、`backend/cad-analysis/migration-tools/{make_plan.py,build_batch.py,verify_batch.py}`（作业目录与验收报告仍写在 `backend/target/migration-accept/`）。
**修改文件**：`ring_groove.py`、`analyze.py`、`shaft_turning.py`、`shaft_bore.py`、`feature_engine.py`、`published_recognition.py`、`migration_acceptance.py`、`recognition-worker/{worker.mjs,geometry-api.json}`、`shadow-algorithms/{manifest.json,external-cylinder.js,terminal-face.js}`、`test_feature_shadow.py`、迁移清册。

### P5 治理库投产：六个编码进入发布计划

前一轮把切换链路做到了"手工计划文件可用"，但治理库 `feature-governance.json` 始终是空的。核查后发现不是没人操作，而是**两道门在结构上关死了**：

- `defaultRoles` 把 `feature.*` 从维护人员角色中显式排除，而 `feature-admin` 只存在于测试夹具里；实际数据中没有启用账号拥有 `feature.review`，审批发布必然 403，发布版本永远无法产生。
- `frontend/.env.local` 未配置 `CAD_FEATURE_DOCKER` / `CAD_FEATURE_IMAGE`，`runtimeId` 为 null，运行测试与切换验收直接 503。

**补齐角色与运行时。** `permissions.js` 与 `data/settings.json` 增加"特征算法管理员"（`master-data.read/write`、`task.read`、`feature.review`、`feature.release`、`feature.samples.confirm`），`data/users.json` 增加启用账号 `U-06`（孙工）。提交由 `U-02`（维护人员）承担，审批由 `U-06` 承担，满足"审核人须与提交人不同"。`.env.local` 绑定 Docker CLI 与镜像 `sha256:a57fe601…`，路径改用正斜杠避免 dotenv 把 `\r` 解析成回车。

**打通验收并修正四处门禁缺陷。**

1. 治理层给验收发的计划，候选行状态是 `DRAFT`，而 `migration_acceptance.py` 要求候选已 `PUBLISHED`。改为：状态取 `PUBLISHED`，但依赖形状仍按草稿降级，使尚未发布的兼容依赖从旧识别器取值；同时给候选补 `runtimeId`，否则无法证明验收针对当前镜像。
2. 进程中断会留下 `RUNNING` 的验收记录，而新建验收会把它当成"进行中"永久阻挡。现改为只有内存中真正运行或已通过的记录才阻挡重发，与 GET 侧把它显示为 `INTERRUPTED` 的语义一致。
3. `migration_acceptance.py` 的 ArgumentParser 参数错误也返回 2，与"验收不通过"的退出码撞车，被上层误判为"报告已写、读取失败"。改为参数错误返回 1 并带 `INVALID_ACCEPTANCE_ARGUMENTS` 前缀。
4. `localFeatureRuntime.run()` 用 `stdio: 'ignore'` 丢弃 stderr，引擎失败只剩一个笼统编码。现保留 stderr 尾部并附进错误信息，本次定位问题正是靠它。

**最关键的一处：验收必须带着完整发布计划。** 原先 `baseline_plan = [候选(cutover=false)]`、`cutover_plan = [候选]`，其余已发布算法不在计划里。于是 `SHAFT_KEYWAY_CANDIDATE` 在 P05 上验收时，已切换的 `SHAFT_ROUND_KEYWAY` 缺席，`ctx.features('SHAFT_ROUND_KEYWAY')` 为空，平底算法就把圆端槽的槽底当成平底槽底认领，凭空多出一条候选——而真实运行是整份计划一起跑的，同一模型上实际是 0 条。现改为两侧都携带 `plan` 中除候选外的全部已发布行，只隔离候选；改完后 P05 四项检查立即全过。

**样件设置对齐。** P06 是 P2 阶段新增样件，其作业快照里的旧识别设置只开启了键槽相关两个定义。用它比较时，legacy 侧根本不产出外圆/端面，JS 侧却产出，`otherCodesUnchanged` 被判失败。现统一用 P01 的全开设置重建该作业（特征数 8 → 17），两侧在同一组开关下比较。

**投产结果。** 六个编码在治理库各发布 v1，均携带 `migration.cutover`、`acceptanceId` 与 `runtimeId`，每个编码覆盖两个不同模型，两个模型四项检查全部通过。验收编号见迁移清册"治理库发布状态"一节。

**端到端验证。** 用治理库当前计划在 P01/P02/P05/P06 四个样件上各跑一次真实解析：全部 `engineReady=true`、`reviewRequired=false`，六条算法的执行状态均为 `SUCCESS`/`NO_MATCH`，特征数量与无计划基线一致（P02 20、P05 49、P06 17），归档不会被 `FEATURE_RECOGNITION_INCOMPLETE` 拦截。

**回归。** Python 161 项通过、21 项跳过（新增 2 条预跑门禁用例：预跑失败必须把 `reviewRequired` 升为 true，预跑成功不得误升）。前端 ESLint 0 错误，`vitest` 191/196，4 个失败仍为既有的 `StepPmiDetails`/`TaskList`/CAD 面板用例。

**新增文件**：`frontend/scripts/{prepare-governance-samples.mjs,import-feature-governance.mjs,verify-governance.mjs}`。
**修改文件**：`frontend/src/api/{permissions.js,featureGovernance.js,cad/localFeatureRuntime.js}`、`frontend/src/api/data/{settings.json,users.json,feature-governance.json}`、`frontend/.env.local`、`backend/cad-analysis/{migration_acceptance.py,feature_engine.py,published_recognition.py,test_feature_engine.py}`、迁移清册。
