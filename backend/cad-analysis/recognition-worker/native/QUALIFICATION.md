# S4.1 R5 原生识别运行时资格记录

## 运行时身份

| 证据 | 已发布 WASM | 原生 QuickJS 开发候选 |
| --- | --- | --- |
| 类型 | Node 24 与 quickjs-emscripten 0.32.0 | Alpine linux/amd64 原生 C Worker |
| 现有镜像标识 | `sha256:a57fe6017277548faaca6c085622626f9e7f31f5d00e08ce722061491a998404` | R5 锁定构建的本机镜像 ID 和单平台 manifest 均为 `sha256:66b4f51558263ea87d9cecd5672feb30c4d6e2ff69b8a7230a2749c3476d3586`。镜像配置摘要为 `sha256:d12f5214a28a40c178673d1dcc37d19c8791bbfdfaba6683dfdbac6df459e316`。R4 对照镜像绑定 `sha256:a956cc4d985771f903d3926c42e2266064699f2c85eae54295ea2a3a8c617556` |
| QuickJS | quickjs-emscripten 0.32.0 默认 Bellard 源码 | Bellard `2025-09-13+f1139494`，上游提交 `f1139494d18a2053630c5ed3384a42bb70db3c53`，归档来自 quickjs-emscripten 标签 `v0.32.0` 的提交 `df4efb9ef2cb25c417ecb57986da462d11b244ed`，其中 `vendor/quickjs` Git 树为 `3bbe4b6493d2e5a538fb43e20fcb2c5ece798cb1` |
| Acorn | 8.15.0，`package-lock.json` 固定完整性摘要 | 8.15.0，仅嵌入原生源码校验器，`acorn.sha512` 与发布包完整性字段一致 |
| Guest Runtime | 共用 `guest-runtime.mjs` | LF 规范化源码 SHA-256 `909b8596242b51ee0985c505937a1e7ce8d18574c5136d6a19a3968f0ad22e1f`。源码校验器 SHA-256 `0539e7387c7b4e919150d1596aec9f4450093b2b97a4db0ab8c9ed883ef675a4` |
| 构建与分发 | `Dockerfile` 与原已发布镜像作为历史证据和回滚参考 | Node 仅生成嵌入资产。Alpine 和 Node 构建基础镜像使用 `Dockerfile.native` 中的摘要，22 项新增或升级的构建工具依赖使用 `apk.lock`。QuickJS 和 Acorn 的 MIT 许可证纳入镜像 |
| 审核 | 保留原发布计划及镜像绑定 | 开发候选已锁定并在 Windows Docker Desktop 上打包。独立 Linux 验收及正式迁移审批须分别取证 |

[Bellard QuickJS 源码](https://github.com/bellard/quickjs/commit/f1139494d18a2053630c5ed3384a42bb70db3c53) · [quickjs-emscripten v0.32.0 变更日志](https://github.com/justjake/quickjs-emscripten/blob/df4efb9ef2cb25c417ecb57986da462d11b244ed/CHANGELOG.md) · [Acorn 8.15.0 发布元数据](https://registry.npmjs.org/acorn/8.15.0)

## 六项算法兼容证据

R4 从真实开发发布计划导出 6 项 `AUTO` 定义。正式导出计划 SHA-256 为 `8cf3c3111e9e3717fcd1c7d0c0257d346322dd8617719bbbb3f909c0f3ec6439`。原生候选在隔离副本中替换运行时绑定，其余源码、参数、依赖及发布配置逐项保留。以下为 R4 的同源 A092-0003、213 面、融合 `VERIFIED`、40 条 PMI 的记录。

| 定义 | 原发布镜像回放 | 原生精确旧上下文 | 原生对照证据与边界 |
| --- | --- | --- | --- |
| `SHAFT_EXTERNAL_CYLINDER` | `SUCCESS`，6 个候选 | `SUCCESS`，6 个候选 | 全量对照接受的 6 条外圆记录，剔除自动编号并按记录排序后相等。使用另一份重新导出的上下文时有合法 `REQUIRE_REVIEW` |
| `SHAFT_FACE` | `ENGINE_ERROR` | `SUCCESS`，2 个候选 | 可复核候选同源执行产物和端面几何。旧镜像输出基准缺失 |
| `SHAFT_RADIAL_HOLE` | `ENGINE_UNAVAILABLE` | `NO_MATCH` | 可复核候选同源执行产物。独立人工真值和成功的旧镜像输出未验证 |
| `SHAFT_RING_GROOVE` | `TIMEOUT` | `SUCCESS`，1 个候选 | 可复核候选同源执行产物和槽几何。旧镜像输出基准缺失 |
| `SHAFT_ROUND_KEYWAY` | `NO_MATCH` | `NO_MATCH` | 可与成功的旧镜像结果对照。阳性样件需独立覆盖 |
| `SHAFT_KEYWAY_CANDIDATE` | `NO_MATCH` | `NO_MATCH` | 可与成功的旧镜像结果对照。阳性样件需独立覆盖 |

原生精确旧上下文回放的系统审核为 `reviewRequired=false`。另一份上下文的外圆审核结果保留在 `native-fresh-evidence-parity.log`。六项在上述 A092 回放的 `geometryCalls` 都是 0。异步精确面积能力另由 `test_async_geometry_queries_use_exact_current_model_area` 和 `test_configured_kernel_boundary_and_exact_geometry` 验证。R4 候选结果不能代替锁定构建的复验。

本机历史证据位于 `backend/target/s41-r4`，包括 `official-runtime-restored.log`、`native-exact-legacy-context.log`、`native-fresh-evidence-parity.log`、`compare-fresh.log`、`native-faults-final.log`、`native-boundary-all.log` 和 `occt-native-full.log`。

## Worker 边界核对

| 项目 | 代码及证据 |
| --- | --- |
| 传输 | C 层输入帧上限 4 MiB、源码 64 KiB、guest 输出 256 KiB。宿主对带信封的响应帧另计大小。超长输入的 Worker 终止及缺失响应由宿主作失败处理。 |
| 内存与 CPU | 宿主 QuickJS 64 MiB、每个 guest 24 MiB、栈各 256 KiB。C 分配及两个 runtime 还受容器的 128 MiB 内存总限额约束。guest 的线程 CPU 中断覆盖求值及 pending job，创建 guest 与宿主 Acorn 校验受外层预算约束。进程累计 `RLIMIT_CPU=2:3`，容器 0.5 CPU，保留绝对墙钟期限。 |
| Promise 与几何 | guest 每次求值最多处理 128 个 pending jobs，未完成 Promise 返回 `RESOURCE_LIMIT`。几何查询经 JSON 往返。宿主执行受限查询，每轮最多 32 项、最多 4 轮、作业内最多 128 次测量。 |
| 可见能力与源码 | Acorn 按 ECMAScript 2023 验证单个 `recognize` 声明，禁止动态加载及危险语法。guest 从新建 QuickJS context 接收 JSON 和受控几何接口。包装层关闭动态求值、非确定性与若干全局能力。容器运行参数保留无网络、只读根、非 root、无 capability、禁止提权、限制进程和文件描述符。 |
| JSON 与错误分类 | guest 输出验证有限数值、普通对象、数组、无访问器和保留键，限制深度 20、节点数 20,000、字符串与键总计 128 Ki 字符。宿主再按业务字段验证。R4 故障回归观察到 `INVALID_SOURCE`、`INVALID_OUTPUT`、`RESOURCE_LIMIT`、`TIMEOUT` 及同容器后续 `OK`。 |
| 多请求及计划 | C Worker 可缓存同一快照的 JSON。每次算法调用新建 guest runtime 和 context，算法状态随释放销毁。作业身份、快照选择、请求对应、租约清理及失败传播仍由 Python 调用层负责。已保存证据覆盖同会话后续运行、快照切换及冷启动。 |

当前接口依赖受信宿主生成协议帧。C 层 `init` 没有独立的几何 schema 和快照摘要握手，`id` 与 CPU 预算由 JS 数值转换得到，输入 JSON 没有单独声明的深度门槛。正式资格审核需记录宿主边界测试和 Worker 直接协议的故障表现，尤其是无效初始化、数值域和输入截断。

对已验证摘要的 QuickJS 归档做源码核对，确认 CVE-2025-69653 和 CVE-2025-69654 对应的两个上游修复都已包含。最终镜像仍需保存完整组件扫描结果与处置记录。[CVE-2025-69653](https://nvd.nist.gov/vuln/detail/CVE-2025-69653) · [CVE-2025-69654](https://nvd.nist.gov/vuln/detail/CVE-2025-69654)

## 重建原生候选

从项目根目录在联网的受控构建环境准备两份公开输入。项目源码和样件无需上传。使用 Git 原始 tar 归档可避免检出配置转换上游字节。

```sh
set -eu
worker=backend/cad-analysis/recognition-worker
work=backend/target/s41-r5
inputs="$work/native-inputs"
mkdir -p "$inputs"
git clone --depth 1 --branch v0.32.0 https://github.com/justjake/quickjs-emscripten.git "$work/quickjs-emscripten"
rev=df4efb9ef2cb25c417ecb57986da462d11b244ed
test "$(git -C "$work/quickjs-emscripten" rev-parse HEAD)" = "$rev"
test "$(git -C "$work/quickjs-emscripten" rev-parse "$rev:vendor/quickjs")" = 3bbe4b6493d2e5a538fb43e20fcb2c5ece798cb1
git -C "$work/quickjs-emscripten" archive --format=tar --output="$PWD/$inputs/quickjs.tar" "$rev" vendor/quickjs
curl --fail --location https://registry.npmjs.org/acorn/-/acorn-8.15.0.tgz --output "$inputs/acorn-8.15.0.tgz"
(
  cd "$inputs"
  tr -d '\r' < "$OLDPWD/$worker/native/quickjs.sha256" | sha256sum -c -
  tr -d '\r' < "$OLDPWD/$worker/native/acorn.sha512" | sha512sum -c -
)

docker build --platform linux/amd64 --build-context native_inputs="$inputs" \
  --build-arg SOURCE_DATE_EPOCH=0 --provenance=false --sbom=false \
  --iidfile "$work/native-image-id.txt" \
  -f "$worker/Dockerfile.native" -t cad-recognition-native:r5 "$worker"
```

保留固定平台的基础镜像、Alpine 签名索引、锁定的 APK 及输入归档。若公共 Alpine 仓库清理了固定版本，使用保留同一批签名包的构建镜像仓库，按需配置 `APK_REPOSITORY`。记录 Docker、Buildx、BuildKit、提交、实际镜像标识、平台和构建日志。用同一工具版本和输入在干净构建器重建两次，对照 Worker 文件 SHA-256 与固定平台镜像。只有实测摘要相等时才记录逐字节复现通过。[Alpine x86_64 构建软件包](https://cdn.alpinelinux.org/v3.22/main/x86_64/) · [Docker 可重复构建说明](https://docs.docker.com/build/ci/github-actions/reproducible-builds/)

R5 记录使用 Docker Desktop 服务端 `29.7.2`、Buildx `v0.36.1-desktop.1` 和 `SOURCE_DATE_EPOCH=0`。首次尝试核对归档成功，后续版本读取遇到上游 `VERSION` 的 CRLF。恢复原有的换行处理后，以同一归档编译并导出镜像成功。最终 Worker SHA-256 为 `c3a3edeed727707923234836e0dd9f27888802a604d45c57fc6c2b3f2f028ddf`。

同参数无缓存重建的 Worker 摘要一致，Docker Desktop 默认导出的 manifest 摘要为 `sha256:580cb4d253a09944d5a06fc2c91882029543a6397f42537e11c9f85faa016b72`。逐层比对中，文件内容、目录清单及权限相同，产生差异的是 Worker 文件和安装目录的 mtime。构建和镜像仓库自动解包同时启用时，Docker Desktop 拒绝 `rewrite-timestamp`。可使用 OCI 文件导出归一化层时间戳。

```sh
docker build --no-cache --platform linux/amd64 --build-context native_inputs="$inputs" \
  --build-arg SOURCE_DATE_EPOCH=0 --provenance=false --sbom=false \
  --iidfile "$work/native-repro-id.txt" \
  --output "type=oci,dest=$work/native-repro.oci.tar,rewrite-timestamp=true" \
  -f "$worker/Dockerfile.native" "$worker"
```

复验时给第二次导出指定另一组文件名，对照 `--iidfile`、OCI `index.json` 的单平台 manifest 摘要、镜像配置与各层摘要。OCI 归一化产物也须绑定自己的摘要执行运行时验收。

开发机实际比较了一次使用构建缓存和一次完整 `--no-cache` 的 OCI 导出。manifest 均为 `sha256:79c50cf866119b02376801567076755b61a6de2bb243887e03c26da4af10b663`，配置和四个层的摘要逐项一致，两份 OCI tar 的 SHA-256 均为 `30ddda7507379d9d7cceaecdd41bb247d3c52639b93c72fd3671cef5ad68cb3c`。归档内 Worker 与开发验收镜像的 Worker 二进制逐字节一致。这项可重复构建证据绑定 OCI 导出物，S4.1-R5 的本机运行套件绑定前表的 `66b4f515…` 镜像。

## 候选镜像打包与 Linux 离线验收

从最终已验证镜像生成 CycloneDX 1.6 SBOM，包含镜像中的 Alpine 包、实际 Worker 摘要以及嵌入的 QuickJS 与 Acorn。构建工具链使用 `apk.lock` 和构建日志取证。随镜像归档保留实际 SBOM、MIT 通知、Alpine 基础镜像对应许可与源码记录、构建日志与验收记录。是否具备再次分发的合规条件由发布审核确认。

开发机生成的离线包位于忽略目录 `backend/target/s41-r5/native-bundle`。19 项组件的 SBOM SHA-256 为 `ec97ea9b2adc0699f392118484701b6163a15cb0ad3029b118b43b96a008f3c2`，镜像 tar 为 `69742388353ff2f5144013e0f4c480aa839611caf62afab6f892c5d9004e5e99`。本机 `docker load` 已成功，导入后镜像 ID 与已测候选一致。按以下步骤在实际 Linux 主机验证导入和摘要。

```sh
set -eu
worker=backend/cad-analysis/recognition-worker
candidate=cad-recognition-native:r5
bundle=backend/target/s41-r5/native-bundle
mkdir -p "$bundle"
docker image inspect "$candidate" --format '{{.Id}}' > "$bundle/image-id.txt"
docker image inspect "$candidate" --format '{{.Os}}/{{.Architecture}}' > "$bundle/platform.txt"
test "$(cat "$bundle/platform.txt")" = linux/amd64
image_id=$(cat "$bundle/image-id.txt")
docker run --rm --pull=never --network=none --read-only --entrypoint /bin/cat "$image_id" /lib/apk/db/installed > "$bundle/apk-installed.txt"
docker run --rm --pull=never --network=none --read-only --entrypoint /bin/cat "$image_id" /usr/local/bin/recognition-worker > "$bundle/recognition-worker.bin"
docker run --rm --pull=never --network=none --read-only --entrypoint /bin/cat "$image_id" /usr/share/licenses/quickjs/LICENSE > "$bundle/QuickJS-LICENSE"
docker run --rm --pull=never --network=none --read-only --entrypoint /bin/cat "$image_id" /usr/share/licenses/acorn/LICENSE > "$bundle/Acorn-LICENSE"
node "$worker/native/sbom.mjs" "$image_id" "$bundle/apk-installed.txt" "$bundle/recognition-worker.bin" > "$bundle/sbom.cdx.json"
docker save --output "$bundle/native-linux-amd64.tar" "$candidate"
(
  cd "$bundle"
  sha256sum native-linux-amd64.tar image-id.txt platform.txt sbom.cdx.json \
    apk-installed.txt recognition-worker.bin QuickJS-LICENSE Acorn-LICENSE > SHA256SUMS
)
```

在隔离的 x86_64 Linux 原生 Docker 主机，用已审核介质内部转移打包产物，以及单独授权的本地 A092 封存证据。在介质读入前从受信审批记录取得 `SHA256SUMS` 摘要并核对。进入离线包目录后执行。

```sh
set -eu
sha256sum -c SHA256SUMS
docker load --input native-linux-amd64.tar
candidate=cad-recognition-native:r5
test "$(docker image inspect "$candidate" --format '{{.Id}}')" = "$(cat image-id.txt)"
test "$(docker image inspect "$candidate" --format '{{.Os}}/{{.Architecture}}')" = "$(cat platform.txt)"
docker info --format '{{.OSType}} {{.Architecture}} {{.OperatingSystem}}'
```

保留 Docker manifest、配置 ID 与离线 tar 摘要的对应关系。不同存储后端显示的 manifest 和配置摘要可能不同，身份核对使用同一字段。开发验证只在隔离的计划副本中设置候选 `runtimeId`，由服务现有身份匹配检查确认镜像。测试使用 `CAD_FEATURE_TEST_DOCKER` 和 `CAD_FEATURE_TEST_IMAGE` 传入已加载镜像。需要跨进程验证时，为同一 Docker daemon 使用相同的独立 `CAD_FEATURE_SLOT_DIR`。

独立 Linux 分批执行原限额下的新容器冷启动、完整六算法计划、双进程五批、宿主负载、资源边界、租约与延迟回收。基线、压力和构建分时执行。每次记录镜像标识、Linux 内核、Docker 版本、运行参数以及时间线和断言结果。独立 Linux 证据在实际运行前保持 **BLOCKED**。

## 迁移与回滚

候选准入需同时具备确切镜像身份、兼容证据、离线 Linux 工况、安全与许可审查、最终全量验收和迁移审批。审批后另行建立新的发布绑定，沿用六项原始算法定义的审查流程。旧镜像及旧运行时标识继续为历史版本提供回放证据。回滚时恢复同一历史绑定的镜像和计划，单次容器路径可以用 `CAD_FEATURE_SESSION=0` 恢复验证。旧镜像 A092 完整回放有三项未完成，因此只可作为保留的回滚工件，其生产连续性需单独评估。
