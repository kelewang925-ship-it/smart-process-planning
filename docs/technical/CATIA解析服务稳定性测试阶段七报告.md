# CATIA 解析服务稳定性测试（阶段七）报告

## 1. 范围

阶段七原方案是「内网部署与稳定性测试：解析节点管理、多任务排队、降级解析、异常恢复与权限控制」。本次按用户要求**只做稳定性测试，不处理内网部署**，因此：

- 在范围内：多任务排队、并发约束、取消、超时、重试、会话恢复、部分结果保留、任务落盘、资源上限、清理与降级错误语义。
- 不在范围内：解析节点管理、权限控制、服务化部署、进程级看门狗强杀、真正切换到 STEP 解析链路。这些属于部署/运维范畴，本报告只在边界一节说明。

**本次没有改动服务实现代码**：稳定性验收直接驱动既有 `TaskManager` 与运行中的 HTTP 服务。测试脚本自身的队列参数与取消时序问题已修正，但服务逻辑未发现缺陷。

## 2. 测试矩阵与结果

| 层次 | 脚本 | 覆盖 | 结果 |
|---|---|---|---|
| 离线队列 | `tests/smoke_stability.py` | 并发/ FIFO / 队列满 / 取消 / 重试 / 恢复 / 部分结果 / 落盘 / 清理 | **22/22** |
| 在线 HTTP | `tests/smoke_stability_http.py --with-parse` | 批量提交 / 顺序 / 无重叠 / 计数 / 产物 / 真实 parse 阻塞排队 / 排队取消 | **15/15** |
| 既有异常路径 | `tests/smoke_failure.py` | 源文件缺失 / 超时判定 / 超时后文档关闭 / 会话恢复后探测 / 零残留 | 5/5（阶段二） |
| 既有服务验收 | `tests/smoke_service.py` | 提交/查询/取消/产物/健康等 | 18/18（阶段二） |
| 回归 | `smoke_semantics` / `smoke_fusion` / `smoke_recognition` | 阶段四/五/六产物 | 各 17/17、20/20 |

### 2.1 离线队列验收（22 项）

用可控假会话和 handler 驱动真实 `TaskManager`，不依赖 CATIA 进程：

- **并发恒为 1**：3 个任务并发执行时，handler 内同时活跃数最大为 1。
- **FIFO**：任务启动顺序与提交顺序一致。
- **队列满**：worker 被阻塞、队列填满 6 个后，第 7 个提交抛 `QueueFullError`；`stats().queued` 准确反映排队数。
- **取消**：排队任务取消后不执行；运行中任务在 handler 返回后被判定为 `cancelled`（COM 调用不可安全中断，这是既定语义）。
- **重试与恢复**：可重试错误（`CATIA_SESSION_UNAVAILABLE`）触发 `recover()`，第 2 次尝试成功；不可重试错误只尝试 1 次。
- **部分结果**：采集完成后会话失效的任务仍保留 `result`，错误独立记录。
- **降级语义**：CATIA 不可达错误码可识别且标记 `retryable=true`，调用方可据此转交 STEP 解析链路。
- **清理与持久化**：停止后 worker 不存活、残留文档被关闭、每个任务都有 `job.json`、计数器与跟踪上限正确。

### 2.2 在线 HTTP 验收（15 项）

对运行中的 `127.0.0.1:8710` 服务执行：

- 批量提交 12 个 `session` 任务，全部 `succeeded`；启动时间单调，执行时间**无重叠**。
- 提交/成功计数器分别递增 ≥12；`job.json` 产物可下载且 id 一致。
- 用真实 `parse` 任务阻塞 worker 期间，确认 `queued >= 1`；提交 3 个排队任务并取消其中 1 个，取消生效且其余任务完成；parse 任务最终 `succeeded`、`native-model.json` 可下载。
- 测试后 `openWorkCopies = 0`，服务状态仍为 `ok`。

实测环境：CATIA V5R20 会话在线（release=20），测试中服务以 `--launch` 模式运行；原始 CATPart 未被改写。

## 3. 稳定性设计复核

现有实现经测试确认的行为：

1. **单 worker 线程**：CATIA 是 STA COM 对象，所有调用在创建它的线程里串行执行；并发恒为 1，不是性能妥协而是硬约束。
2. **超时是"标记 + 事后回收"**：`threading.Timer` 只标记 `timed_out`，等 COM 调用真正返回后再判定结果并保留部分产物；Python 无法安全中断阻塞中的 COM 调用。
3. **重试与会话恢复分离**：`retryable` 决定是否重新入队，`recover_session` 决定是否重建 COM 引用；只在服务自建实例且 `allow_restart` 时才退出拉起进程。
4. **原始文件保护**：只打开任务目录中的工作副本，收尾校验原始件 sha256；失败路径同样关闭文档。
5. **不关用户文档**：仅关闭 `Documents.Open` 后计数增加的文档。

## 4. 边界与未覆盖项（诚实记录）

- **进程级看门狗**：`task_manager.py` 注释明确把"强制中断卡死的 COM 调用"留给阶段七。真正实现需要外部进程守护或在服务进程内做硬退出，会丢失用户桌面 CATIA 现场，属于部署/运维决策；本次按用户要求不处理，仅完成可安全执行的标记式超时验收。
- **真正的降级解析**：当前 CATIA 不可用时只返回可重试错误码（`CATIA_SESSION_UNAVAILABLE`），由调用方决定是否转交既有 OCCT STEP 链路；服务本身没有自动切换解析引擎。
- **服务重启恢复**：任务状态落盘到 `job.json`，但服务重启后不会自动重新入队未完成的任务；这属于节点管理与部署范畴。
- **权限控制 / 多节点**：未做鉴权、租户隔离、节点注册与调度，按用户要求排除。
- **超时重试的幂等风险**：`JobTimeoutError` 标记为可重试，慢模型可能被重复解析；测试中未触发真实超时重试路径，既有阶段二验收覆盖了单次超时判定。

## 5. 相关文件

- 离线验收：`services/catia-parser/tests/smoke_stability.py`
- 在线验收：`services/catia-parser/tests/smoke_stability_http.py`
- 既有异常验收：`services/catia-parser/tests/smoke_failure.py`
- 被测实现：`app/core/task_manager.py`、`app/core/session_manager.py`、`app/handlers.py`、`app/api/routes.py`

运行方式：

```bash
cd services/catia-parser
python tests/smoke_stability.py                    # 离线，无需 CATIA/服务
python tests/smoke_stability_http.py               # 需服务在 8710 运行
python tests/smoke_stability_http.py --with-parse  # 追加真实 parse 排队/取消测试
```
