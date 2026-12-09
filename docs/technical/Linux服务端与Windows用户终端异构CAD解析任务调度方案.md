# Linux 服务端与 Windows 用户终端异构 CAD 解析任务调度方案
> CAD-EXT-02 | V1.0 | 2026-12-09 | 待实施。S3 已报告完成，S4 尚未实施；当前厂内无 Windows 部署服务器。
> 依赖：CAD-EXT-01 本地连接器；CAD-EXT-05 安全语义与 S4.0 门禁。

## 1. 设计约束
Linux 主服务采用现有 Java/MySQL 架构，前端 React/JS/Ant Design/Vite；当前本地 Node API 只能用于开发验证，不得将其通过测试等同于 Java 生产链路上线。Windows 终端仅做 CATIA 专属操作，Linux 负责 OCCT/OCP/CadQuery、融合、OCR、Quiddity、工艺推理。现有 nativeCatiaClient.js 传入 sourcePath/outDir 且直接 copyFile 的同盘假设必须解耦。保持既有 STEP、CATIA_FOLDER、审核与归档接口兼容。
首版不要求 Redis、RabbitMQ 或 MinIO；利用现有 MySQL 事务队列、服务器文件目录/已有对象存储实现，后续按规模替换。禁止同时引入两套业务任务权威。所有 API 路径与表名为建议，实施前检查项目已有规范、表结构和权限。

## 2. 服务职责与数据流
```mermaid
flowchart TD
  A[Web 创建作业] --> B[Java CAD 编排与任务队列]
  B --> C{输入格式}
  C -->|CATPart| D[待用户 Agent 领取]
  C -->|STEP 或旧识别包| E[Linux 几何提取]
  D --> F[Windows COM 串行采集]
  F --> G[上传不可变证据清单]
  G --> E
  E --> H[跨引擎映射与 PMI 候选融合]
  H --> I[生成原生提示]
  I --> J[加工特征识别]
  J --> K[ManufacturingModel 审核与归档]
```
CATIA parse/geometry/capture 可独立子任务，但属于同一总作业与同一源文件快照；总作业不能在必需融合步骤未结束时标 COMPLETE。允许早期只读预览（明确版本与未完成状态），不得悄然替换已审核快照。
几何提取与特征识别逻辑拆分：analyze.py 先建立同一 faces 表、geometry-context 与拓扑；在同一计算上下文内完成融合及 hints，再进入 Python/JS 算法；跨进程必须有可验证的精确几何持久化与身份映射，不依赖重读 STEP 后序号一致。现有 S3 注册表在识别后才写盘，S4 必须调整真实调用顺序（详见 CAD-EXT-05）。

## 3. 数据模型
| 实体 | 核心字段/约束 |
|---|---|
| cad_device | device_id, owner_id, org_id, public credential fingerprint, capabilities, agent_version, last_seen, state, revoked_at；设备凭据独立于网页会话 |
| cad_job | job_id, owner_id, source_artifact_id, source_sha256, scope_key, input_kind, selected_device_id, job_revision, engine_mode, completion, fusion_status, readiness, created_at |
| cad_subtask | task_id, job_id, kind, dependency_ids, attempt, lease_id, lease_until, assigned_device, status, progress_seq, idempotency_key, error_code, result_manifest_id；唯一任务+尝试 |
| cad_artifact | artifact_id, job_id, attempt_id, kind, byte_size, sha256, storage_key, media_type, producer/version, parent_hashes, created_at, verified_status |
| cad_event | event_id, job_id, task_id, seq, event_type, actor_id, device_id, time, sanitized_details |
沿用现有任务、审核、权限实体，避免重建用户库；按项目迁移规范新增必要字段，禁止直接删除生产数据。证据引用不可使用客户端绝对路径作为服务器可信标识；storage_key 由服务端生成。已确认档案不可变，复解析生成新 job/revision。

## 4. API 契约（设计稿）
| 方法与路径 | 职责与权限 |
|---|---|
| POST /api/cad/devices/pairing | 已登录用户产生一次性配对码 |
| POST /api/cad/agent/pair | 设备兑换受限、可撤销凭据；验证码限速 |
| POST /api/cad/agent/heartbeat | 设备心跳与能力上报 |
| POST /api/cad/agent/tasks/claim | 只领取归属账号、设备与能力匹配的可运行任务 |
| POST /api/cad/agent/tasks/{id}/accept | 本地用户确认，绑定 lease 与 attempt |
| POST /api/cad/agent/tasks/{id}/progress | 单调 seq、受限状态迁移，重复幂等 |
| POST /api/cad/artifacts/init | 校验任务授权、kind、预计 size/hash，取得上传会话 |
| PUT /api/cad/artifacts/{id}/chunks/{n} | 分块幂等上传，限大小与速率 |
| POST /api/cad/artifacts/{id}/complete | 校验完整 hash 与 size，原子登记 |
| POST /api/cad/agent/tasks/{id}/finish | 提交 manifest，核对源 hash、任务 lease 和产物依赖 |
| GET /api/cad/jobs/{id} | 用户查看自己有权访问的任务与证据 |
| POST /api/cad/jobs/{id}/cancel | 请求取消，不能保证中断 COM |
| POST /api/cad/jobs/{id}/retry | 新 attempt，旧结果隔离 |
| DELETE /api/cad/devices/{id} | 解除绑定/撤销 token |
下载使用服务端授权的 artifactId 或短时限域 URL；禁止传入任意 URL、绝对文件路径。所有接口检查组织/用户/设备/任务/lease；访问权限在服务端执行，不信任前端角色字段。消息只含白名单任务与参数，不下发脚本。推荐 HTTPS 长轮询为 MVP（无需 WebSocket 常连接代理配置），WebSocket 仅通知，任务状态以数据库为准。

## 5. 租约、重试与幂等
claim 在事务内原子选择任务并更新 leaseId/attempt；数据库锁或条件更新防止双领取。连接器以 taskId+attemptId+leaseId 作为 fencing token，服务端拒绝过期尝试、已撤销设备与错误作业的进度/结果。心跳独立于 COM worker，建议初始 15s 心跳、60s 在线判断、租约 120s 可续租（参数需按真实负载测试）。采集操作 147s 不应被短 HTTP timeout 终止；传输超时与任务预算独立。失联后状态 WAITING_AGENT/LEASE_EXPIRED，不立即同会话重复执行；用户明确重试、新 attempt 与旧产物隔离。
取消区分 CANCEL_REQUESTED、CANCELLED（确认停止）与 COM_HUNG；模态框阻塞不能假报取消成功。迟到上传允许隔离留档诊断，但绝不能替换已提交结果。每个事件 seq 单调；上传分块重复内容 hash 相同才幂等，冲突拒绝。结果提交采用事务登记+不可变 manifest 原子提交，避免部分文件已到却显示完成。
文件传输：固定分块大小可配置，服务端验证累计字节、完整 SHA256；写入临时目录后原子移动，同存储卷；不信任压缩包内路径，禁 zip-slip/解压炸弹/符号链接；保留原件及证据按企业留存政策，清理失败/废弃任务的临时文件；不重复上传未变化且授权范围内的内容。

## 6. Manifest 与阶段状态
```json
{
  "schemaVersion":"cad-evidence-manifest/v1",
  "jobId":"JOB-001","attemptId":"ATT-01","sourceSha256":"<64hex>",
  "producer":{"deviceId":"DEV-01","agentVersion":"<pinned>","catiaRelease":"20"},
  "artifacts":[
    {"kind":"NATIVE_MODEL","artifactId":"ART-1","sha256":"<64hex>","size":100,"status":"AVAILABLE"},
    {"kind":"STEP","artifactId":"ART-2","sha256":"<64hex>","size":200,"status":"AVAILABLE"}
  ],
  "unavailable":[{"kind":"PMI_GRAPHICS","code":"CAPABILITY_UNAVAILABLE"}],
  "completion":"PARTIAL"
}
```
大小为示例非实测。父产物哈希、规则/引擎版本、输入快照绑定必须校验；native-model.json 的 source.sha256 与源文件匹配，native-geometry 与 STEP 同源且同版本。Linux 生成 geometry-context、geometry-mappings、pmi-associations、semantic-model、evidence-identity、native-design-hints、result.json、model.glb 等，纳入同一 manifest/字节 Hash。
| 状态维度 | 设计 |
|---|---|
| engineMode | STEP_ONLY / DUAL_SOURCE / GEOMETRY_ONLY / NATIVE_ONLY / FAILED，兼容既有 FUSED 旧值迁移 |
| fusionStatus | NOT_APPLICABLE / NOT_STARTED / RUNNING / PARTIAL / COMPLETED / FAILED |
| completion | RUNNING / PARTIAL / COMPLETE / FAILED（映射既有代码状态） |
| acquisition | 按来源 AVAILABLE/PARTIAL/UNAVAILABLE/NOT_TESTED |
| readiness | DRAFT/NEEDS_REVIEW/READY_FOR_CANDIDATE_PLANNING/BLOCKED，映射现有 manufacturingModel.validation |
COMPLETE 只是执行完成，COMPLETED 只是融合过程完成；不代表 PMI 均确认。NATIVE_ONLY 无有效几何禁止几何依赖归档；合法 GEOMETRY_ONLY 只能输出可用几何与待核要求，不伪造原生信息。STEP_ONLY 不要求 Agent；AP203 可能无 PMI，源完整性状态显式提示。可选 OCR/Quiddity 失败不丢主产物。多体/装配未验证，不自动放行生产推理。

## 7. 安全、权限和内网部署
Linux：Java API、MySQL、现有前端、独立 Python 几何 worker、独立 OCR/Quiddity 环境；明确各容器/进程文件权限、CPU/内存配额、健康检查、日志和备份；对象存储可选，不擅自增加基础设施。Windows Agent 主动出站 HTTPS，不开放入站端口；企业 CA 与设备认证、凭据轮换/撤销、网络代理配置。用户只可获取其授权零件。服务器文件不可直接通过路径访问；审计保存谁、何时、何设备、什么版本、何源文件、执行结果。
离线部署准备 wheelhouse/二进制、依赖锁定、哈希校验、SBOM，禁止生产运行时 pip install 联网下载，禁止未经授权上传厂内文件。CATIA 授权、终端安全审批是前置条件。正式环境 Node→Java 的路径必须逐项实测，不能只证明开发模拟 API。

## 8. 迁移步骤
B0：S4.0 审计与接口清单；B1：抽象 engine provider（local 同机开发 / remote agent / STEP-only），保留旧入口兼容；B2：MySQL task/artifact/lease 及模拟 Agent E2E；B3：真实 Windows 连接器与 Linux 测试环境；B4：编排器实际融合、证据审核归档与重解析；B5：故障注入、安全评审、离线部署包。默认 feature flag 关闭，灰度按设备/用户启用；失败回滚到已验收本地/STEP 路径，历史档案不改写。
阶段验收：两账号隔离、两设备竞争、断点续传、坏 hash、越权 artifact、租约过期、乱序事件、重复提交、源 hash 不符、Agent 离线、CATIA 卡死、部分采集、STEP-only、旧识别包、重解析与审计快照等均有可复核测试。实机 Linux/Windows 至少一次真实全链路；记录吞吐、p50/p95 延时、文件大小、CPU/内存；环境缺失标 BLOCKED，不以单机 mock 宣称跨平台验收。
