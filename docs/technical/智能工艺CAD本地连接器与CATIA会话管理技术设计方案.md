# 智能工艺 CAD 本地连接器与 CATIA 会话管理技术设计方案
> 文档编号：CAD-EXT-01 | V1.0 | 2026-12-09 | 状态：待实施、待实机验收
> 适用分支：refactor/cad-dual-engine-v2-s3；当前开发到 S3，S4 未开始。本系列设计增补 V2.0 方案，不表示新功能已实现。
> 部署约束：厂内没有可部署的 Windows 服务器；Linux 运行中心服务，Windows 工艺员终端运行经批准的本地连接器。无需 CATIA 内部插件，但必须获准运行本地程序，并具有合法 CATIA 会话及授权。

## 1. 背景、问题与目标
现有 services/catia-parser 已有 COM/Automation、STA worker、工作副本保护、原生 PMI、设计数据、几何提取、STEP 导出。S2 曾发生无许可证配置导致 COM 模态框阻塞、取消不能打断调用；S3 实测全量原生几何 165 面、362 边，几何采集 147 秒，原生 parse 约 27 秒。浏览器不能直接访问 Windows COM，Linux 也不能运行此 Windows 自动化栈。旧客户端传 sourcePath/outDir，默认共享本地磁盘，不能跨操作系统使用。不得把 CATIA 安装在 Linux 容器、Wine 或 Session 0 中并宣称生产可用。
目标是复用解析器而不是重写：用户在网页选择 CAD 文件或已保存 CATIA 文档，经设备配对、任务授权、本地工作副本解析、上传证据，服务端完成其余处理。支持多用户、多设备、断线重连，不开放工艺员电脑的入站端口。Linux 可直接处理 STEP，CATPart 没有在线授权设备时应显示等待或提供显式替代路径。

## 2. 范围与阶段门禁
- 首版 Windows 10/11（以厂内实际版本为准）、CATIA V5R20、单用户单会话串行、已保存 CATPart；CATProduct/多体、未保存快照、跨用户节点调度不默认支持。
- 新建本地连接器为独立模块；现有 catia-parser 保留本地开发入口，生产由连接器调用固定解析适配器。不可由服务器传任意 COM 脚本、PowerShell 或 Python 代码。
- S4.0 先检查 S0～S3（详见 CAD-EXT-05 §3），P0 未闭环禁止融合正式接线；连接器可在隔离分支做 POC，不得提前发布制造事实。
- 工厂终端不允许安装时可采用经审批的便携版；若连运行 EXE/脚本也禁止，则本方案无法成立，只能手工导出 STEP 或受控宏数据包；不能以浏览器权限规避企业策略。

## 3. 架构与模块
```mermaid
flowchart LR
  U[工艺员浏览器] --> L[Linux Java API]
  A[Windows CAD Agent] -->|主动 HTTPS / 长轮询| L
  A --> W[本机 CATIA STA worker]
  W --> C[用户 CATIA 会话]
  L --> O[Linux OCCT 与融合服务]
  L --> F[内网证据存储]
  A -->|受限文件上传下载| F
  O --> F
```
建议 services/cad-local-agent/ 下划分 app/pairing.py、connection.py、task_worker.py、catia_bridge.py、file_transfer.py、session_state.py、spool.py、tray.py、config.py、packaging/、tests/。路径均为建议，Codex 先核对已有结构、避免重复建设。Python 复用已验证 pycatia/pywin32，托盘优先轻量原生 UI 或 PySide6，经许可证及分发审查；PyInstaller 优先 one-dir（便于排障、依赖核验），单 EXE/便携版可后续验证。禁止假定开发环境 Python 已安装到每台工艺电脑。跨平台模块不导入 Windows COM；服务端融合模块移至/复用可独立运行的纯 Python 包，不能令 Linux 因顶层 win32com import 失败。

## 4. 用户交互与设备配对
1. 从内网发布地址下载经签名/校验的连接器，用户启动托盘程序；显示服务器地址、版本、CATIA 状态和最近任务。
2. 网页已登录用户发起一次性短时配对；本地连接器输入码或打开受控配对页面，服务端绑定 userId、deviceId、tenant/组织、可用 scope；配对码单次使用、限速、过期，禁止在日志中打印。
3. 连接器使用可撤销设备凭据主动连接服务端。心跳报告能力（CATIA 版本、COM 会话、是否忙、支持任务版本），不上传用户电脑完整路径和所有打开文件。凭据采用 Windows Credential Manager/DPAPI 等用户级受保护存储。
4. 网页显示本机设备在线、CATIA 已连接/未启动/待授权/忙碌。多个设备时用户显式选择；仅当前账号绑定的授权设备可领取其任务，不跨账号共享。
5. 选择上传 CATPart（服务器持有原件、Agent 下载副本）或“从本机 CATIA 选取文档”（本机确认后读取已保存文件，上传原件或按企业策略提交可审计快照）。浏览器不能自行枚举任意本地文件。活动文档名称仅在用户发起选择后返回有限清单/opaque documentToken。
6. 未保存文档提示用户自行保存或取消；不得自动 Save/SaveAs 覆盖原件，也不得偷偷将用户当前会话中其他零件上传。初版仅支持已经保存且可校验的磁盘文件。
7. 用户确认本次解析可能占用 CATIA；显示进度、暂停领取/拒绝任务、取消请求、打开日志、解除配对。离线设备不自动换成其他用户设备。

## 5. 会话与任务执行
会话优先 GetActiveObject；未运行提示用户自行启动并完成许可证配置，默认不 Dispatch 启动，不抢占用户编辑过程。只有企业授权且用户确认后允许连接器启动自己的 CATIA 实例；记录 launchedByAgent，不能关闭用户打开的 CATIA。检测当前 Windows 交互会话、权限级别/位数兼容、COM 注册、版本、许可可观察状态；连接成功不等于许可证可用。预检用最小只读调用，无法获取许可详情时如实标 UNKNOWN。
本地队列一个 STA worker，每项 CoInitialize/释放 COM 引用遵守原实现；同一会话 parse、geometry、graphic capture 串行。CATPart 建工作副本，记录输入字节 SHA256；开副本前记录已打开文档状态，完成后只关闭自己打开的副本，尽力恢复活动文档、相机、选择集、标注可见性，不误关闭或保存用户文档。可由同一采集任务一次打开副本完成多种提取，也可拆子任务但必须绑定同源 Hash，避免重复操作和并发 COM。
建议状态：
| 维度 | 值 |
|---|---|
| Agent | OFFLINE / ONLINE / BUSY / PAUSED / REVOKED |
| CATIA | NOT_RUNNING / CONNECTED / LICENSE_UNKNOWN / LICENSE_BLOCKED / SESSION_BUSY / COM_HUNG / UNAVAILABLE |
| Task | OFFERED / ACCEPTED / DOWNLOADING / RUNNING / UPLOADING / SUCCEEDED / PARTIAL / FAILED / CANCEL_REQUESTED / WAITING_USER / EXPIRED |
心跳与执行线程分离，COM 卡死时仍可上报；取消是请求不是实际停止。COM 阻塞超时隔离 worker、提示用户处理弹窗，禁止自动杀死用户 CATIA；只有连接器拥有且经批准的实例才可受控重启。旧任务迟到产物必须经 lease/attempt fencing 判定，不覆盖新任务。
本地 spool 按 jobId/attemptId 建 ACL 隔离目录，限制磁盘使用与保留周期；文件先 .partial 下载并校验，原子改名；任务终态和上传确认后按策略清理，失败保留脱敏诊断。不把厂内零件放进 Git、公共云或第三方模型。

## 6. 适配器输入输出（设计契约，接口以 CAD-EXT-02 为准）
```json
{
  "schemaVersion":"cad-agent-task/v1",
  "jobId":"JOB-001","attemptId":"ATT-001","deviceId":"DEV-001",
  "kind":"CATIA_ACQUIRE",
  "source":{"artifactId":"SRC-001","sha256":"<64hex>","format":"CATPART"},
  "capabilities":["NATIVE_MODEL","STEP_EXPORT","NATIVE_GEOMETRY","PMI_GRAPHICS"],
  "policy":{"workCopyOnly":true,"allowLaunch":false,"captureGraphics":false}
}
```
本地适配器只接受白名单 kind、受限参数，校验 schema/文件大小/扩展名/真实格式。回传 manifest：原件 hash、采集版本、CATIA release、运行环境、每个产物 size/sha256/mediaType、采集状态和失败原因。native-model.json、input.step、native-geometry.json、pmi-graphics-manifest.json 按实际获得情况登记，不以空文件冒充成功。图形采集详见 CAD-EXT-03。正式服务接口、授权 token、租约详见 CAD-EXT-02。
开发模式可使用同机 loopback 接口（只绑 127.0.0.1、限域、鉴权），生产不以浏览器直接访问 localhost 作为主路径；不可暴露无鉴权 CATIA HTTP API 到局域网。

## 7. 打包、运维与安全
构建 Windows x64（实际 CATIA/COM 兼容性实测）；锁定 Python/pywin32/pycatia 版本及安装清单，打包 COM 相关模块、必要 DLL 与运行依赖，验证无 Python 环境终端。内部发布包附版本、SHA256、SBOM、LICENSE/NOTICE、签名或企业软件审核。默认不自行提权、不注册自动启动服务；可配置当前用户登录启动（经批准）。升级只在任务空闲时执行，验证签名，允许回滚；不能从公网自动下载模型或代码。HTTPS 校验企业 CA；禁止 verify=false；服务端来源 allowlist，拒绝任意 URL/路径遍历/符号链接逃逸；限制任务输入、输出和日志。对日志做路径、token、零件编号脱敏，保留 jobId/attemptId 和错误码。
错误码建议 CATIA_NOT_RUNNING、CATIA_LICENSE_BLOCKED、CATIA_SESSION_BUSY、COM_HUNG、UNSAVED_DOCUMENT、SOURCE_HASH_MISMATCH、AGENT_OFFLINE、UPLOAD_INCOMPLETE、LEASE_EXPIRED、CAPABILITY_UNAVAILABLE；记录真实异常/HRESULT，不能用一个 FAILED 掩盖所有情况。

## 8. 实施与验收
A0：审查 S3、现有客户端/服务协议、企业安全与许可证，先定义接口契约。A1：托盘/会话探活/手工配对 POC（仅模拟服务）。A2：实际用户会话的只读副本 parse/geometry。A3：Linux 真实服务远程调度、证据上传、融合接入。A4：离线安装包、故障注入、回归与安全审查。
| 测试 | 通过条件 |
|---|---|
| 正常工作站 | 用户本机 CATIA 完成原生解析+STEP，Linux 收到全部实际产物并校验 |
| 无 CATIA/许可证 | 明确阻塞或降级，界面不显示虚假在线可解析 |
| 两账号/设备 | 非授权设备不可领取、下载、提交或查看其他用户任务 |
| 源文档保护 | 原件前后 SHA256 一致，用户其他文档不关闭、不保存 |
| 并发/取消/断网 | 同会话不并发；取消请求如实；重连不重复提交、迟到结果拒绝 |
| 工作站无 Python | 审批版分发包正常运行；失败诊断可复现 |
| STEP 直传 | 不要求 Agent 在线 |
| 图形采集失败 | 保留原生语义和几何，记录部分成功，不制造标注 |
| 无权限运行软件 | 明确不可行，提供经审批的手工导出路径 |
交付：代码、安装/卸载说明、终端配置手册、模拟测试+真实 Windows/Linux E2E 日志、安全清单和回滚说明。无实机或审批环境标 BLOCKED；不得用 mock 冒充厂内部署验收。

## 9. 配套文档
CAD-EXT-02 负责任务协议与 Linux 编排；CAD-EXT-03 原生图形；CAD-EXT-04 eDOCr2；CAD-EXT-05 多源语义及 S4.0 审计门禁；CAD-EXT-06 Quiddity。参考仓库既有 S1/S2/S3 报告、V2.0 总方案。以上是设计，不代表已经完成部署。
