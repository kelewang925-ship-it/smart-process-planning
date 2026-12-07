# CATIA 解析服务阶段二报告

> 对应《升级 CATIA 解析方案》阶段二：**建立独立 CATIA 解析服务**，
> 完成文件打开、任务管理、文档关闭、异常恢复、接口封装。
>
> 实测环境：CATIA V5R20（`release=20`）、Python 3.12.14、pycatia 0.10.1、
> FastAPI 0.165.2、uvicorn 0.55.0；样件 `A092-0003huosaigan.CATPart`。

## 一、结论

阶段二已完成并通过验收：**13/13 常规用例 + 5/5 异常用例通过**，CLI 的 `probe` / `parse` 回归无退化。
服务可以接受 HTTP 提交、串行排队、打开工作副本解析、关闭自己打开的文档、超时后重建会话，
原始 CATPart 的 sha256 与修改时间均未变化。

## 二、进程与线程模型

方案要求"独立交互式用户会话中的解析进程、单实例并发 1、多任务排队"。落到实现上是：

```
uvicorn（1 个进程，禁止 --workers > 1）
  └─ FastAPI 线程池：只做参数校验 / 入队 / 查状态，绝不碰 COM
       └─ 唯一 worker 线程：持有 STA COM 连接，串行消费队列
            └─ CATIA.Application（复用已开实例，或服务自建）
```

之所以必须用单 worker 线程，是因为 CATIA 是 STA COM 对象：跨线程调用要么 marshaling 失败，
要么被 CATIA 拒绝。并发度 1 不是性能妥协，是 COM 的硬约束。

## 三、模块落点

| 文件 | 职责 | 对应方案模块 |
|---|---|---|
| `app/core/com_manager.py` | 建立 COM 连接、读取版本 | COM Manager |
| `app/core/session_manager.py` | 会话单例、工作副本、文档生命周期、受控恢复 | Session Manager |
| `app/core/task_manager.py` | 队列、状态机、超时、重试、任务落盘 | Task Manager |
| `app/core/vba.py` | 绕过 pycatia 空壳接口的 VBA 桥 | — |
| `app/extractors/` | 特征树 + 参数 + PMI 提取 | Feature / PMI Extractor（阶段三、四） |
| `app/handlers.py` | `parse` / `probe` / `session` 三类任务处理器 | — |
| `app/api/` + `app/schemas/` | FastAPI 接口与 DTO | 内网 HTTP API |
| `app/config.py` | `CATIA_PARSER_*` 环境变量配置 | — |
| `tests/` | 常规 / 异常两组验收脚本 | — |

## 四、五项能力的实现

### 1. 文件打开：只开工作副本

`SessionManager.open_work_copy()` 把原始件 `copyfile` 到 `jobDir/<jobId>/source.CATPart` 再打开。
保留 `.CATPart` 扩展名是必须的——CATIA 靠扩展名判定文档类型，同时与既有 `analyze.py` 的约定一致。

任务收尾用 `verify_original_untouched()` 比对原始件 sha256；验收里还额外比对了 `st_mtime_ns`。
没有一步会写原始件。

### 2. 任务管理：状态机 + 队列 + 超时重试

状态：`queued → running → succeeded / failed / timeout / cancelled`。

- 队列容量 32，超限返回 `QUEUE_FULL`（429）。
- 排队中的任务可取消；运行中的任务只置 `cancel_requested` 标记，等 COM 调用返回后生效。
- 每次状态变化落盘 `jobDir/<jobId>/job.json`，便于运维追溯。
- 超时是**标记 + 事后判定**：`threading.Timer` 先置 `timed_out`，等 COM 调用真正返回后再判 `JOB_TIMEOUT`。
  Python 无法安全中断阻塞中的 COM 调用（CATIA 弹窗、大模型加载都可能卡住），
  真正的强制中断属于阶段七的进程级看门狗。
- 超时任务会保留 handler 已完成的部分结果（`partial result`），
  否则运维看不到"工作副本是否关闭、原始件是否被动过"。
- 可重试错误（`CATIA_SESSION_UNAVAILABLE`、`JOB_TIMEOUT`）按 `maxAttempts` 退避重试（2s、4s）。

### 3. 文档关闭：只关自己开的

`Documents.Open` 对已打开的文档会返回同一对象。用打开前后 `Documents.Count` 是否变化判断 `owned`：

- `owned=True`：服务自己开的，任务结束必关（成功、失败、超时、异常路径都关）。
- `owned=False`：用户原本就开着，**服务绝不关闭**，只在日志和结果里标注。

验收结束时 `openWorkCopies=0`，你的 CATIA 窗口和 A092 零件没有被关掉。

### 4. 异常恢复：重连优先，重启受控

`SessionManager.recover()` 分两种情形：

- 会话是 attach 到用户桌面实例的：**只重建 COM 引用，绝不 kill CATIA 进程**。
  杀进程会丢用户现场，这条默认禁止。
- 会话是服务自己 `Dispatch` 拉起的，且显式给了 `--allow-restart`：
  先 `application.quit()` 优雅退出，再重新 `Dispatch`。不使用 `taskkill`。

`session` 探测任务有个细节：不可达本身不算任务失败，而是作为 `result.summary.connected=false` 返回，
这样"检测连接"按钮能拿到明确结论而不是一个 500。

### 5. 接口封装

| 方法 | 路径 | 说明 |
|---|---|---|
| `POST` | `/v1/jobs` | 提交，202 + `jobId`；`kind` = parse / probe / session |
| `GET` | `/v1/jobs?limit=20` | 任务列表 |
| `GET` | `/v1/jobs/{id}` | 状态与结果摘要 |
| `POST` | `/v1/jobs/{id}/cancel` | 取消 |
| `GET` | `/v1/jobs/{id}/artifacts/{name}` | 产物下载，文件名白名单 |
| `GET` | `/v1/health` | worker + 会话缓存快照 + 计数器 |
| `GET` | `/v1/capabilities` | 最近一次成功的 probe 摘要 |

接口层不调用 COM，健康状态读 worker 定时刷新的缓存（默认 30 秒），
避免外部请求把 COM 调用拖进 FastAPI 的线程池。

## 五、验收结果

### 常规用例（`tests/smoke_service.py`，13/13）

| 检查项 | 结果 |
|---|---|
| 健康接口 / 会话探测（release=20） | PASS |
| parse 任务成功、40 条 PMI / 61 条面引用 | PASS |
| 原始文件 sha256 + mtime 未变 | PASS |
| 工作副本已关闭 | PASS |
| 产物接口可下载（66221 bytes） | PASS |
| probe 任务成功（12 可用 / 6 不可用 / 1 待确认） | PASS |
| 能力查询接口可用 | PASS |
| 排队任务可取消、2 个排队任务串行完成 | PASS |
| 结束后无残留文档 | PASS |

计数器：`submitted=6, succeeded=5, failed=0, timedOut=0, cancelled=1, retried=0`。

### 异常用例（`tests/smoke_failure.py`，5/5）

| 检查项 | 结果 |
|---|---|
| 源文件缺失 → 404 `SOURCE_FILE_MISSING` | PASS |
| 2 秒超时 → `state=timeout` + `JOB_TIMEOUT` | PASS |
| 超时任务仍关闭工作副本并保留 partial result | PASS |
| 超时触发会话重建（`recoveries=1`）后仍可探测 | PASS |
| 异常后无残留文档 | PASS |

### CLI 回归

`python -m app.main probe` / `parse` 用 `--attach --keep-open` 重跑，
分别输出 `issues=0`、`part=A092-0003活塞杆 / 26 shapes / 318 参数 / 40 标注 / 61 面引用`，与阶段一/四一致。

## 六、踩过的坑

1. **`source` 字段类型**：`session` 任务没有源文件，`JobView.source` 写成 `str` 会让提交接口 500。
   改为 `str | None`。
2. **探测任务未建立会话**：`handle_session()` 一开始直接读 `health()`，此时 `session` 还是 `None`，
   只返回缓存的 `unknown/disconnected`。必须先 `ensure()`，且 `CatiaUnavailable` 不当成任务失败。
3. **partial result 判定顺序**：超时是在 handler 返回后才转成 `failure` 的，
   所以"保留 partial result"的判断必须放在超时判定**之后**，否则 `failure` 仍是 `None`，结果被丢弃。
4. **VBA 桥的老坑**（阶段一遗留，仍适用）：数组必须 `Dim arr() As Variant`；
   `For i = 0 To n - 1` 会让内存宏编译失败且报错指向函数名；`GetSurfaces` 回填的是字符串。
5. **进程管理**：后台任务停止时杀掉的是 shell，Python 子进程可能仍占用 8710。
   重启前用 `netstat -ano | grep :8710` 确认 PID。

## 七、边界与下一步

- 只支持 CATPart；CATProduct 装配未支持（会返回 `NOT_PART_DOCUMENT`）。
- 超时不能硬中断 COM，CATIA 弹窗仍会卡住 worker；进程级看门狗属于阶段七。
- 多节点调度、权限控制、降级解析、引擎管理页面属于阶段七，当前服务只是单节点。
- 原始文件通过本地绝对路径提交，适合内网共享盘 / Java 服务落盘后调用；
  **尚未实现 HTTP 文件上传**，如需上传要单独做（并注意文件大小与病毒扫描）。
- 下一步建议先做「候选面组 → 人工确认 → 面绑定表」，把阶段五前置原型里 13 条可收敛的尺寸类落地；
  再做阶段二到 Java 主业务的联调（任务提交 / 轮询 / 产物拉取）。
