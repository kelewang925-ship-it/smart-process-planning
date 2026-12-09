# CAD 双引擎 V2 重构阶段报告 · S4.1-R4 运行时稳定性专项

S4.1 稳定性门禁 **BLOCKED**。原生候选通过冷启动、宿主 CPU 压力和 OCCT 全量。完整链路第二批有一条 CATIA 几何采集超时，五批双进程识别有两条启动相关超时。正式运行时维持原 `runtimeId`。

## 基线与既有证据

开发分支 `codex/cad-dual-engine-s4-review`，审查基线 `fd987bbd03d330d0ef5d17d0d0b551be1ef9ca47`，开工时本地 HEAD 和本地远程跟踪引用一致。台账第 18 节的 174 项 OCCT 通过属于 R4 开工前基线。既有实机日志记录一轮 A092 冷容器失败及一轮双路完整并发，其中一条识别成功、一条失败。

R3 的冷容器退出 137 与 Docker 内核 CPU 硬限额记录相符。旧诊断镜像在容器内进入 Node 脚本时约使用 2.07 秒进程 CPU，在 QuickJS 调用编译后约使用 2.92 秒，随后管道结束。证据保留在本机 `backend/target/s41-recovery`。R4 需要复测并关联容器状态、内核记录、阶段诊断及宿主清理时间线。

Docker 的 0.5 CPU 是调度配额，`RLIMIT_CPU` 的 soft 2 秒与 hard 3 秒针对进程生命周期累计 CPU。QuickJS 的单算法 CPU、内存 24 MiB 与栈 256 KiB 仍按 guest 执行控制，外层 128 MiB 容器内存和墙钟期限分别适用。开工时 `CONTAINER_SLOTS` 在 Python 模块内实例化，每个独立的分析进程各占一组额度。R4.3 记录了替换为跨进程配额及回收的实测。

R4 代码主要位于 `backend/cad-analysis/feature_engine.py`、`container_slots.py` 与 `published_recognition.py`，分别覆盖传输和回收、跨进程所有权及预执行失败传播。`recognition-worker/Dockerfile.native` 与 `recognition-worker/native/` 为独立开发候选，`guest-runtime.mjs` 供两种镜像共用。`frontend/src/api/cad/localCadAnalysis.js` 保证融合证据缺失的作业正确标识为 `PARTIAL`。新增和延伸的验收覆盖位于 `test_feature_engine.py`、`test_container_slots.py` 与 CAD API 和审核测试中。

## 容器截止时间与阻塞写入

旧实现把取得 slot 和等待 READY 的时间预算再次交给算法请求。可控时钟回归在 1 秒期限、握手耗时 1.1 秒的条件下复现旧实现仍发送请求并返回 `OK`。更改后，slot 等待、启动、握手、请求和几何回调共用一次算法的绝对截止时间。第二项回归让容器客户端的 stdin 写入阻塞，验证宿主在预算到期后终止该客户端，再进入既有容器清理路径。

从 `backend/cad-analysis` 运行 `../../.venv-cad/Scripts/python.exe -B -m pytest -q -p no:cacheprovider test_feature_engine.py::ContainerSessionStartupTest`，3 项通过，退出码 0，耗时 22.26 秒。该结果覆盖本轮新增的截止时间和写入故障回归。容器收帧上限、清理失败与跨进程并发的验收仍在进行。

同目录执行 `../../.venv-cad/Scripts/python.exe -B -m pytest -q -p no:cacheprovider test_feature_engine.py::DockerBoundaryTest --tb=short`，使用 R3 固定镜像 `sha256:b2f880b1ed96b3820573597b0a021b3b21c7db9c92aee8b8a61912e9eb9bb2f1`。5 通过、2 失败，耗时 89.51 秒，退出码 1。快照切换测试在第一份快照就返回 `ENGINE_ERROR`。guest 超时后的第二算法状态满足原预期，但启动计数为 2，未达到原有单容器复用断言。需以阶段诊断确认启动、guest 限时和进程退出之间的先后关系。

收帧限制为 256 KiB 输出加 128 字节协议开销，接收队列最多容纳两帧。超长、截断或超出队列容量的帧导致引擎失败。Docker 删除失败时保留精确容器名和进程内配额，重启前先重试清理。预执行的清理失败会保留在最终 `cleanupFailed` 和 `reviewRequired`，包括其后发布阶段成功的情况。该回归在修复前失败，修复后运行 `../../.venv-cad/Scripts/python.exe -B -m pytest -q -p no:cacheprovider test_feature_engine.py::CutoverPlanTest test_feature_engine.py::ContainerSessionStartupTest`，10 项通过，耗时 6.22 秒，退出码 0。进程间配额仍待修复和验证。

## WASM 新容器冷启动回放

从仓库根目录执行 `./.venv-cad/Scripts/python.exe -B -u backend/target/s41-r4/cold-wasm.py`。脚本记录每次 Worker 状态，并以容器名过滤 Docker 事件。使用实际 A092-0003 的 213 面且带原生提示的快照，规范化摘要 `57dff98cc152149994637165769998b02147291b71ea7b0697e93bdd7292b932`。诊断镜像 `sha256:1d854377f87895758921776e8b9b6e2547e2139c6c0afbfbf9f17f81fa30493f`。探针源码摘要 `3145542468da612365ced8083aca3a571a9090d4df83f581faf182611eadf778`。通过条件为 `OK` 和 `{"candidates":[]}`。脚本自身退出码 0，五次探针中两次失败。运行使用已开启的 Docker Desktop，每次新建容器。日志位于本机 `backend/target/s41-r4/cold-wasm.log`。

| 次数 | Worker 状态 | 调用耗时 | 容器退出码 | 判据结果 |
|---|---|---:|---:|---|
| 1 | `ENGINE_UNAVAILABLE` | 11.117 秒 | 137 | 失败 |
| 2 | `TIMEOUT` | 15.248 秒 | 137 | 失败 |
| 3 | `OK` | 7.524 秒 | 0 | 通过 |
| 4 | `OK` | 6.167 秒 | 0 | 通过 |
| 5 | `OK` | 5.188 秒 | 0 | 通过 |

五个容器都记录了 `destroy`。第一轮 VM 内核在 UTC 09:27:26.413 记录 CPU 硬限额，09:27:28.096 容器退出，宿主在 09:27:29.071 发出强制删除。第二轮在 UTC 09:27:40.032 最后一次报告 `acorn_ready`，进程已累计约 3.05 秒 CPU、采样 RSS 约 59.8 MiB。内核随后在 09:27:40.438 记录 V8 线程触发 CPU 硬限额，09:27:41.722 容器退出，宿主在 09:27:45.223 发出强制删除。两条容器事件均未出现 `oom`，退出发生在主动删除之前。第二轮的调用耗时包含清理，12 秒的算法墙钟预算仍适用。成功回放的进程退出 CPU 样本分别为 2.966、2.459、1.815 秒。阶段 RSS 样本无法替代容器的内存峰值。

R4.1 冷启动门禁 **BLOCKED**。本轮只回放一个诊断探针，实际已发布的完整识别计划、同一 Windows CATIA 会话中的完整 CATPart 链路和并发压力矩阵仍待验证。

## R4.2 原生 QuickJS 验证

状态 **IN_PROGRESS**。从 `quickjs-emscripten` 标签 `v0.32.0` 核对其默认 Bellard QuickJS 源码，标签提交为 `df4efb9ef2cb25c417ecb57986da462d11b244ed`，`vendor/quickjs` 树为 `3bbe4b6493d2e5a538fb43e20fcb2c5ece798cb1`，`VERSION` 为 `2025-09-13`。Alpine 3.22 一次性容器验证了 GCC 14.2.0。第一次构建因上游头文件的未用参数触发 `-Werror`，改用系统头文件目录后重建通过，保留探针源码的警告门禁。日志位于本机 `backend/target/s41-r4/build-native-bootstrap*.log`。[上游 v0.32.0 源码](https://github.com/justjake/quickjs-emscripten/tree/v0.32.0)

原生镜像 `sha256:f9261244848d8f9e0dbf1900157d29cc899783a83e8fdb098790e9292b6f0ccc` 在与现有 Worker 相同的 Docker CPU、内存和隔离参数下创建 QuickJS runtime 和 context，使用 24 MiB guest 内存及 256 KiB 栈上限，确认 guest 全局没有 `os`、`std` 或 `require`。本次从 Docker CLI 调用到退出共 2.352 秒，进程 CPU 样本为 137,757 µs，stdout 返回 `READY`，退出码 0。该探针只测试原生初始化和一条能力检查语句。协议兼容、算法执行、资源峰值、超限处理和正式切换尚未验收。

独立原生 Worker 镜像已构建，镜像为 `sha256:e198275865f872af8a9848d84ecc511cab96433fe315eed47566def1979eac37`。`Dockerfile.native` 用独立 `quickjs` 构建上下文读取上游锁定源码。构建将现有 Acorn 校验器和 WASM 与原生共用的 guest 函数嵌入二进制。原生宿主将协议和源码校验放在独立宿主 QuickJS runtime，每次算法请求新建 24 MiB 内存、256 KiB 栈的 guest runtime，guest 仅接收 JSON。首次构建因 Windows 导出版本文件的 CRLF 触发版本校验失败，兼容两种换行后重新构建成功。构建日志为 `build-native-poc.log` 和 `build-native-poc-retry.log`。

由上游标签提交执行 `git archive --format=tar HEAD vendor/quickjs` 后，将目录解包至本地构建上下文。实际构建命令为 `docker build --build-context quickjs=backend/target/s41-r4/native-vendor/vendor/quickjs --iidfile backend/target/s41-r4/native-poc-cached-geometry-id.txt -f backend/cad-analysis/recognition-worker/Dockerfile.native -t cad-recognition-native:r4-geometry-cache backend/cad-analysis/recognition-worker`。构建上下文只包含公开 QuickJS 源树、代码和依赖锁文件。厂内样件、派生几何和执行日志保留在本机忽略目录。

从仓库根目录执行 `./.venv-cad/Scripts/python.exe -B -u backend/target/s41-r4/native-smoke.py`，同一 A092-0003 快照和探针在五个新容器均返回预期 `OK` 与空候选。单次调用耗时分别为 7.059、2.589、4.262、6.162、6.368 秒，退出阶段累计进程 CPU 约 0.419–1.583 秒，五次进程峰值 RSS 最大约 12.55 MiB。另有一组同容器、每个 guest 100 ms 的故障回归。非法源码、CPU 超时及后续请求通过，非法输出和内存用例先触发 CPU 超时，未达到各自的原断言。两次求值阶段采样 CPU 增量约 206 和 108 毫秒。该组判定脚本退出码 1，日志为 `native-smoke.log`。原生 POC 已通过此冷启动探针门禁，完整识别、错误分类与结果等价性仍未验收。

最新候选以同一命令、快照、源码和 100 ms guest 预算复跑，退出码 0，日志为 `native-faults-final.log`。五个新容器的真样件探针均返回预期结果。同一个故障容器上依次获得 `INVALID_SOURCE`、`INVALID_OUTPUT`、`RESOURCE_LIMIT`、`TIMEOUT`、`OK`，保持原故障断言和超时后复用。运行结束按识别所有权标签查询 Docker，无该专项识别容器遗留。

## 实际发布计划

以真实开发 API 的 `activeFeaturePlan` 从 `frontend/src/api/data/feature-governance.json` 读取当前发布状态，得到六项 `AUTO` 识别定义。导出的计划字节摘要为 `8cf3c3111e9e3717fcd1c7d0c0257d346322dd8617719bbbb3f909c0f3ec6439`。六项均绑定 `sha256:a57fe6017277548faaca6c085622626f9e7f31f5d00e08ce722061491a998404`，本机镜像标签为 `cad-recognition-worker:p5`。回放使用现有 A092 收据、原始发布计划和对应的镜像，在独立目录运行。正式发布定义及镜像绑定未修改。

从仓库根目录执行 `./.venv-cad/Scripts/python.exe -B -u backend/target/s41-r4/replay-published-plan.py`。重新提取 213 个规范面并通过融合验证，保留 40 条 PMI。分析进程退出码 0，耗时 225.979 秒。六项算法全部报告 `TIMEOUT`，执行耗时含清理为 8.096–22.962 秒，最终 `reviewRequired=true`，回放断言退出码 1。日志为 `actual-published-plan-replay.log`。本机节点测试与该回放有重叠，回放期间出现三次本机测试失败，包含两条直接 `TIMEOUT` 及一条特征冲突优先结果失败。同一版本以 Node 24.3.0 串行重跑 `test_feature_engine.py::FeatureEngineTest` 得到 18 项通过，16.51 秒，退出码 0。并发下的三项失败保留为压力线索。

回放结束后发现一个容器仍处于 `Created`，结果没有 `cleanupFailed`。Docker VM 日志显示 UTC 09:42:40.920 已收到创建，09:42:50.272 返回删除，09:42:51.438 才返回创建。主机取消附着客户端后，daemon 仍可能完成已提交的创建，当前删除逻辑不能保证消除延迟注册。已核对精确名称、原镜像及 `Created` 后清理该单个容器，并确认消失。该证据使超时后延迟创建、作业所有权和跨进程清理成为 R4.3 的未通过项。

用 `./.venv-cad/Scripts/python.exe -B -u backend/target/s41-r4/replay-published-plan.py native` 执行第一次原生完整计划回放。本机隔离计划仅调整候选 `runtimeId`，逐行比较确认六项源码、参数、依赖和发布配置一致。候选定义摘要 `0fb102d52eb25baaed246cda992a8f5953dc7565067a4fdd1418c45842456c1b`。几何链路得到同样的 213 面和 40 条 PMI，融合 `VERIFIED`。两个算法为 `ENGINE_UNAVAILABLE`，四个为 `TIMEOUT`，没有 guest 执行诊断。分析进程耗时 230.314 秒、退出码 0，验收脚本退出码 1，日志为 `native-published-plan-replay.log`。随后确认 Docker Desktop 未运行，Linux 引擎命名管道不存在。恢复 Docker Desktop 后查到引擎 29.7.2。该回放需在引擎恢复后重试。

## R4.3 跨进程配额和延迟创建恢复

两个 Worker 名额现在由操作系统锁协调。会话和单次容器均在请求 daemon 创建之前写入 `pending`，收到 Docker 创建确认后更改为 `created`，再附着启动。进程异常退出会释放操作系统锁，留下持久记录供其他进程恢复。恢复先核对容器的所有权标签，再使用完整容器 ID 删除。同一 Docker daemon 的分析进程需要使用同一状态目录。默认目录为服务账户下的 `.smart-process-planning/recognition-slots-v1`。部署端可用 `CAD_FEATURE_SLOT_DIR` 指定同一受控本地目录。

Docker 29.7.2 对从未创建过的名称执行 `rm --force` 返回 0。首轮真实 Docker 回归因此暴露出初版修复仍把缺失误判为已清理。现在 `pending` 状态必须先观察到匹配所有权标签的容器再删除，提前收到的缺失响应会保留状态和配额。若 daemon 一直无法提供创建结果，需结合其日志判断后再处理记录。清理尝试失败也会保留制造审核要求。

在 Docker Linux 引擎命名管道缺失时，真实 `docker create` 直接返回连接错误和退出码 1。旧逻辑把两个未提交创建的记录都留在配额目录，后续请求直到墙钟期限。新增回归在修复前失败。现在仅当客户端明确报告连接目标不存在时清除未提交的记录，模糊超时仍保留。`CAD_WORKER_TRACE=1` 时宿主 stderr 会单独记录创建请求、创建结果与收到 `READY` 的时间点。Windows 定向复测 16 项通过，31.30 秒，退出码 0，日志为 `lease-offline-regression.log`。

从 `backend/cad-analysis` 使用 `../../.venv-cad/Scripts/python.exe -B -m pytest -q -p no:cacheprovider test_container_slots.py test_feature_engine.py::ContainerSessionStartupTest test_feature_engine.py::CutoverPlanTest test_feature_engine.py::DockerBoundaryTest::test_real_docker_recovers_a_container_registered_after_timeout --tb=short`，最初 14 通过、2 失败，10.87 秒，退出码 1。修正后 16 项通过，10.62 秒，退出码 0。镜像 `sha256:c5164ba89547224cf88c5c1a707e7e9a465101eb352d7a7818081aa07e4bd313`，原始记录为 `lease-focused.log` 和 `lease-focused-retry.log`。覆盖第二进程不能取得第三个额度、进程异常退出后读取同一容器记录、标签不匹配时保留容器，以及真实 daemon 延迟注册后恢复回收。该回归通过测试注入控制创建请求的次序。原 A092 并发完整链路和 Linux 同类故障仍待验证。

使用同一 WASM 容器镜像、本机 Node 24.3.0、Python 3.12.14 和 pytest 9.2.0 完成含 Docker 与 NIST 的 OCCT 全量。命令为 `../../.venv-cad/Scripts/python.exe -B -u -m pytest -v -p no:cacheprovider --basetemp=../target/s41-r4/occt-lease-full -rs --tb=short`。日志为 `occt-lease-full.log`。184 通过、2 失败、0 跳过，63 子测试通过，耗时 946.17 秒，退出码 1。`test_a_different_snapshot_is_never_answered_from_the_cached_geometry` 在第一组几何就返回 `TIMEOUT`。`test_guest_timeout_keeps_the_container_for_the_next_algorithm` 的两个算法状态正确，容器启动计数为 2，未满足原先一次启动的断言。构建原生镜像的部分时段与本次回归重叠。两个失败仍阻断本轮 WASM 全量验收。

新版原生候选在同一测试入口执行 OCCT 全量。命令为 `../../.venv-cad/Scripts/python.exe -B -u -m pytest -v -p no:cacheprovider --basetemp=../target/s41-r4/occt-native-full-temp -rs --tb=short`，镜像 `sha256:a956cc4d985771f903d3926c42e2266064699f2c85eae54295ea2a3a8c617556`。Node 24.3.0 仍用于本机 Node 测试。结果为 190 通过、0 失败、0 跳过，63 子测试通过，722.18 秒，退出码 0。日志 `occt-native-full.log` 包含八项 Docker 边界、两项 NIST 语义用例及 NIST 图形符号用例通过记录。原 WASM 失败的快照切换和 guest 超时后容器复用在同一次候选全量均通过，原断言保留。

## CATIA 服务全量

从 `services/catia-parser` 执行 `../../.venv-cad/Scripts/python.exe -B -u -m pytest -q -p no:cacheprovider --basetemp=../../backend/target/s41-r4/catia-suite-temp tests --tb=short`。119 项通过，11.19 秒，退出码 0。前一次使用系统临时目录为 103 通过、16 个夹具设置错误，原因是当前运行账户无法扫描 `D:\TEMP\pytest-of-kele`，退出码 1。新运行全部使用测试目录配置，未修改断言。日志为 `catia-full-retry.log` 和 `catia-full-workspace.log`。本机安装了 CATIA V5R20。独立回环服务已经启动，未配置受控重启，也未接入正式环境。

## 前端开发回归

从 `frontend` 使用 Node 24.3.0 执行 `node node_modules/vitest/vitest.mjs run src/api/cad src/features/cad-analysis`，22 个文件通过、1 个文件失败，138 项通过、1 项失败，无跳过，508.65 秒，退出码 1。`StepPmiDetails.test.js` 的基准来源冲突确认用例超过原 5 秒测试时限。该轮与部分容器、CATIA 开发诊断重叠，结论仍为 **PARTIAL**，保留原断言及超时。日志为 `frontend-cad-vitest.log`。

两次设定两个 worker 的全量仍为 138 通过、1 超时，分别耗时 323.90 秒和 269.06 秒。分段记录显示，自渲染开始到完成字段编辑为 1.373 秒，第一次不勾选冲突确认的提交直到 5.194 秒才由 React 测试辅助函数返回，告警在 5.358 秒可见，最终保存断言在 5.641 秒达到。表单使用 Ant Design 的 `scrollToFirstError`，JSDOM 在这条路径模拟滚动耗时较多。测试只替换无布局的 JSDOM 滚动副作用，保留真实表单验证、错误文案、阻止提交和确认输出断言。故障用例定向单测为 4.755 秒、退出码 0，修改后的两目录全量仍待复验。日志为 `frontend-cad-vitest-matched-workers.log`、`frontend-final-cad-vitest.log`、`frontend-conflict-timing.log` 和 `frontend-conflict-no-scroll.log`。

修正测试滚动副作用后，两目录全量以一个 Vitest worker 执行，23 文件、139 项全部通过，无跳过，272.29 秒，退出码 0，日志为 `frontend-cad-final-all.log`。在上述运行开始后补入真机降级状态修复与新增回归。最新的证据完整性和 CATIA HTTP 定向套件共 20 项通过，7.58 秒，退出码 0。覆盖读取现有降级作业时返回 `PARTIAL`、原 `job.json` 字节对应数据未更改、原生七条 PMI 均保留及同作业 ID 状态轮询。日志为 `frontend-fusion-partial-verified.log`。含最新修复的前端完整套件待复验。

在后端资格验证结束后，从 `frontend` 顺序执行最新 `node node_modules/vitest/vitest.mjs run src/api/cad src/features/cad-analysis --minWorkers=1 --maxWorkers=1`、`node node_modules/eslint/bin/eslint.js src tests` 和 `node node_modules/vite/bin/vite.js build`。Vitest 为 23 文件、140 项通过，0 失败、0 跳过，237.43 秒。ESLint 宿主耗时 6.457 秒，生产构建宿主耗时 56.864 秒，三项退出码均为 0。构建仍有现有大产物块提示。证据为 `qualification-frontend-summary.log` 和 `frontend-latest-*.log`。

`node node_modules/eslint/bin/eslint.js src tests` 退出码 0，宿主耗时约 20.45 秒。`node node_modules/vite/bin/vite.js build` 退出码 0，宿主耗时约 72.65 秒。构建提示现有产物块大小超过 500 kB，日志分别为 `frontend-eslint.log` 和 `frontend-build.log`。

## 原生候选对照进展

与 WASM 保持一致，原生宿主在 `init` 时缓存序列化后的几何。每个算法仍把 JSON 放入新建 guest 后解析、冻结并运行。更新后的镜像为 `sha256:a956cc4d985771f903d3926c42e2266064699f2c85eae54295ea2a3a8c617556`，构建退出码 0。第一轮选择了七个容器回归，快照切换、guest 超时后复用、guest 内存、其余隔离及延迟注册检查共六项通过。`test_parent_deadline_removes_container` 在原 2 秒算法期限后仍观察到延迟创建的容器，退出码 1。该轮排除了绑定 Node 入口点的内核检查。后续把测试探针改为两种镜像共用的 Alpine 命令，保留内核隔离及精确面积原断言，同时在既有 5 秒清理时限内重试延迟注册，已启动包含全部容器用例的复测。

使用更新后的候选镜像运行 `../../.venv-cad/Scripts/python.exe -B -u -m pytest -v -p no:cacheprovider test_container_slots.py test_feature_engine.py::ContainerSessionStartupTest test_feature_engine.py::DockerBoundaryTest --tb=short`，20 项通过，0 跳过，71.01 秒，退出码 0，日志为 `native-boundary-all.log`。涵盖全部 8 个 Docker 边界用例，其中精确面积为 `78.53981633974483`，原断言保留到小数点后 12 位。该结果只覆盖候选容器与生命周期定向范围。OCCT 候选全量和仓库正式运行时的门禁仍待验证。

恢复 Docker 后，用更新后的候选镜像回放历史采集证据。六项实际算法均执行，得到 2 项 `SUCCESS`、3 项 `NO_MATCH`、1 项 `REQUIRE_REVIEW`，无 Worker 超时或引擎故障，`reviewRequired=true`。分析进程耗时 83.955 秒、退出码 0。回放脚本要求无待审核特征，退出码 1，日志为 `native-restored-plan.log`。该轮容器退出样本累计 CPU 约 1.006 秒、进程峰值 RSS 约 12.34 MiB。与真实 CATIA 新采集作业比较，STEP、原生模型和原生几何字节摘要均不同。审核分歧待同一份证据对照，保留原有审核门禁。

Docker 恢复后也用真实新证据及原 `feature-definitions.json` 对照原发布镜像。`official-runtime-restored.log` 记录六项分别为 1 项 `SUCCESS`、2 项 `NO_MATCH`、1 项 `ENGINE_UNAVAILABLE`、1 项 `TIMEOUT`、1 项 `ENGINE_ERROR`，融合 `VERIFIED`。分析进程退出码 0、耗时 98.639 秒，验收退出码 1。原发布镜像仍无法提供本样件的完整等价基准。

最新原生候选使用同一真实快照做五次冷启动，单次宿主耗时分别为 2.113、2.620、1.545、1.723、2.291 秒，累计进程 CPU 约 0.272–0.504 秒，线程 CPU 约 0.256–0.481 秒，峰值 RSS 最大约 12.47 MiB。Docker 五次均记录 `die` 退出码 0 和 `destroy`，无残留。命令为 `./.venv-cad/Scripts/python.exe -B -u backend/target/s41-r4/cold-wasm.py`，显式指定候选镜像文件 `native-poc-cached-geometry-id.txt`，日志为 `native-cold-strict.log`。

## A092-0003 CATPart 本机实测

从仓库根目录执行 `node backend/target/s41-r4/native-live.mjs r4-com-wake 1`，通过开发 API 将 A092-0003 上传到本机回环服务，在同一个 CATIA V5R20 会话中重新采集。作业 `d6883d39-210b-4857-8cdf-4591281b31d4` 使用第一版原生候选镜像。阶段依次为 CATIA 转换、原生几何、OCCT 几何提取、规范注册表、融合及识别。融合为 `VERIFIED`，213 个规范面、208 条特征记录、40 条 PMI。六项实际算法为 3 项 `SUCCESS`、3 项 `NO_MATCH`，`reviewRequired=false`。墙钟 533.323 秒，退出码 0。样件 SHA256 为 `b6a6e1c63c6cd9549b47f68015a4633d9a5221f8e496273a29f58322ae741b44`，日志为 `native-live-r4-com-wake.log`。两批双路真机回归另行记录。

用完全相同的实机证据重新执行候选对照时，首次仍出现外圆 `REQUIRE_REVIEW`。检查发现隔离回放漏复制正常业务暂存的 `feature-definitions.json`，改变了兼容识别输入，测试结果不可用于运行时等价性判断。补齐后，新版原生镜像在 `native-exact-legacy-context.log` 得到与真机初版相同的六项结果和审核状态，耗时 91.511 秒，退出码 0。容器退出日志显示累计进程 CPU 约 0.670 秒，进程峰值 RSS 约 11.95 MiB。

`compare-fresh.log` 记录 STEP、213 面的几何和六项执行状态完全一致。208 条特征按所有业务字段比较并排除自动编号及行顺序后全部匹配。按原 `F` 编号逐行比较，有 30 行的面归属和参数位置不同，严格相等断言退出码 1。制造字段集合一致，编号顺序仍需单独追踪，不能据此宣称原有特征 ID 跨运行稳定。已启动五批双路离线识别，首批两个进程均通过，墙钟 108.377 秒。该矩阵复用同一份真实证据，在不同工作目录和进程中重放；实机新作业隔离由另行提交的 CATPart 作业验证。

编号差异的 30 行均为既有 Python `SHAFT_FREEFORM_REGION`。`shaft_outer_profiles.py` 的 `_components` 从集合 `remaining` 取起点，连通分组的输出顺序依赖集合迭代。六条已发布 JavaScript 定义版本、摘要、归属集合和参数一致。该轮保持已发布 Python 和 JavaScript 算法实现不变。

本机 Node 复用进程回收现已限制等待时间。无法确认退出会保留原进程句柄并触发审核。单次 Docker 路径现在也按最大帧大小读取，截断、超长或多帧响应失败后走原容器回收路径。相关传输和配额定向回归 14 项通过，10.62 秒，退出码 0，日志为 `transport-final-focused.log`。原生容器边界需用这一轮源码重新执行。

Docker Worker 的报告字段现在按容器类型及固定镜像摘要记录，不再把原生镜像标成 `quickjs-emscripten`。本机 Node 的身份字符串仍保留其真实运行时版本。发布计划继续要求 `runtimeId` 与镜像一致，治理证据继续按 `/sha256:…` 后缀校验。身份和本机回收测试 2 项通过，11.68 秒，退出码 0。

新版候选的第一批双路 CATPart 完整链路通过，退出码 0，两个独立真实作业耗时 435.540 秒与 641.094 秒，均保留 213 个规范面和 40 条 PMI，六项算法状态、几何摘要和审核状态一致。日志为 `native-live-r4-dual-01.log`，第二批已提交。五批双进程离线识别前两批退出码均为 0，批次墙钟分别为 108.377 秒和 119.789 秒。

第二批是真机完整链路 1 通过、1 未完成融合，命令退出码 1。作业 `cb5dcd64-e26c-42c3-94b1-44543bf085da` 完整通过，710.616 秒。作业 `d7122f87-6488-49f6-8e45-f807e763dd14` 的原生几何子作业 `670c3d52de7b464d` 第 1 次尝试在原 300 秒执行期限被标记超时，最终 `JOB_CANCELLED`，未产生融合证据。此支路保留了已有 CATIA 模型与 STEP，但 `fusionStatus=UNAVAILABLE` 的同时存储了错误的 `completion=COMPLETE`。改为新作业记录 `PARTIAL`，已有作业读取时按同一口径返回原证据，原 `job.json` 保持原字节。回环服务仍串行执行 COM，未延长排队、执行或轮询期限。日志为 `native-live-r4-dual-02.log` 和 `catia-live.stderr.log`，本轮无法通过第二批实际完整链路门禁。

第三批两个作业在 `SHAFT_RADIAL_HOLE` 均为 `TIMEOUT`。批次共 165.933 秒，两个作业的失败耗时含清理分别为 14.858 秒和 14.217 秒。日志为 `r4-recognition-3-1.log` 和 `r4-recognition-3-2.log`。一条请求从完成容器创建到宿主收到 `READY` 耗费 9.426 秒。相关 Worker 能记录正常退出，末次 CPU 样本约 1.18–1.48 秒。这轮表明冷启动出现了独立于累计 CPU 硬限额的墙钟问题，不能凭前两批通过判定并发稳定。

五批双进程离线识别最终为 8 个通过、2 个超时。第四、五批两个作业均通过，批次墙钟分别为 147.564 秒和 144.604 秒，整组脚本退出码 1。命令为 `./.venv-cad/Scripts/python.exe -B -u backend/target/s41-r4/recognition-matrix.py standard r4-recognition`，配置继承已验证的真实证据目录和共享容器配额。这轮与正常开发回归及真机作业有部分重叠，日志为 `recognition-matrix.log`。

命令 `./.venv-cad/Scripts/python.exe -B -u backend/target/s41-r4/recognition-pressure.py pressure-native` 在原有两路识别加五个有界宿主 CPU 进程的条件下连续执行三批。每批以同一个开始信号释放两个 Worker 和五个宿主负载进程，负载进程沿用原 80 秒墙钟上限，并在该批结束时回收。三批各两个作业均返回预期探针结果并确认回收。批次墙钟 14.394、10.723、16.012 秒，包含清理。六个 Worker 的最大累计进程 CPU 0.841 秒，进程峰值 RSS 最大约 12.62 MiB，退出码均为 0。每批完成时五个宿主负载进程仍存活。此压力轮使用原有 A092 探针，完整六算法的压力证据以双进程矩阵单列结果为准。日志为 `native-host-pressure.log` 与 `pressure-native` 子目录。

Linux 配额文件锁以 `alpine:3.22` 容器和 `python3 -B -m unittest -v test_container_slots.py` 验证，3 项通过，2.892 秒，退出码 0。仅挂载配额实现和测试两个源码文件，日志为 `linux-slot-tests.log`。真实 CATIA 保持 Windows 端采集。

## 阶段门禁与回滚

| 阶段 | 状态 | 当前依据 |
|---|---|---|
| R4.0 资源与生命周期诊断 | PARTIAL | 有宿主、Docker 内核和 guest 时间线，已分离 CPU 硬限额、daemon 离线、延迟注册与宿主超时。当前峰值证据为进程 RSS。 |
| R4.1 WASM 稳定性 | BLOCKED | A092 探针冷启动 3/5，WASM 全量 2 项失败。 |
| R4.2 原生 POC | VERIFIED | 独立候选以原限额通过低 CPU 故障分类及压力场景。相同证据上的特征集合一致，既有兼容特征自动编号存在差异。正式切换仍待用户确认。 |
| R4.3 配额与回收 | VERIFIED | Windows、Linux 跨进程锁、异常退出、延迟注册恢复、容器身份和当前实测清理均通过。 |
| R4.4 传输稳定性 | VERIFIED | 绝对截止时间、阻塞写、有界收帧、迟到响应隔离、清理和原镜像身份核对通过最新候选全量及故障回归。 |
| R4.5 A092 稳定性 | BLOCKED | 五次冷启动与 3 批宿主 CPU 压力通过。五批离线 8/10。真机两批双路 3/4，第二批一条命中原 CATIA 几何时限。 |
| R4.6 全量回归 | PARTIAL | 原生候选 OCCT 全量 190 项、CATIA 119 项、最新 CAD 前端全量 140 项通过，ESLint 和 Vite 退出 0。A092 部分真实完整链路与原发布镜像对照仍未通过。 |

原生 QuickJS 目前仅作为开发候选，已发布识别记录与原镜像绑定保留。正式运行时切换需用户验收确认。开发环境停止使用原生候选时可撤除候选计划和镜像配置，继续使用与原 `runtimeId` 匹配的镜像。会话复用故障可用既有 `CAD_FEATURE_SESSION=0` 切回隔离单次容器路径，再复验原故障。若需回滚本轮代码，应在开发分支以反向提交撤回 R4 改动并重新验证，保留 `fd987bbd03d330d0ef5d17d0d0b551be1ef9ca47` 基线。处理遗留容器前须核对预约记录与容器标签和 ID，避免影响其他作业。S4.1 当前门禁 **BLOCKED**，S4.2 继续冻结。

保留原发布镜像可维持已审批的 `runtimeId`，但实测不能提供稳定的 A092 完整识别结果。独立原生 QuickJS 候选已显著降低该样件上的冷启动 CPU 和进程 RSS，在原限额下适合继续开发验证。候选转为正式运行时前，需要闭环两路完整识别的宿主附着延迟，以及 CATIA 单会话下的几何采集超时。下一步可对照现有 `create` 后附着与一次 `docker run --cidfile`，使用经验证的容器身份文件与持久配额核对回收行为，并以同一证据、期限和负载做 A/B 测量。当前分支仍保留两段式创建与附着实现。[Docker 容器身份文件选项](https://docs.docker.com/reference/cli/docker/container/run/#capture-container-id---cidfile)

本轮试验结束后停止了独立的回环 CATIA HTTP 服务，未主动关闭 CATIA 应用。证据报告与代码仅用于当前开发分支的阶段验收，正式环境未部署。
