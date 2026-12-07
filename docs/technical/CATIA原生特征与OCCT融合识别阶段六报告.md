# CATIA 原生特征与 OCCT 融合识别（阶段六）技术报告

## 1. 目标与原则

阶段六对应《升级 CATIA 解析方案》路线图中的「升级加工特征识别引擎」：让**可配置特征识别算法同时使用 CATIA 原生设计特征与 OCCT 几何计算结果**。

坚持三条原则：

1. **不替换 OCCT**：CATIA 提供设计意图与引用线索，OCCT 提供几何事实与加工特征判定，二者并列保留。
2. **设计特征 ≠ 加工特征**：一个 `Shaft` 旋转特征可能包含多个外圆、端面、台阶、锥面；一个加工特征也可能由多个设计特征构成。原生特征只能降级为「候选提示」，不直接成为加工特征。
3. **不伪造证据**：无法从 PMI 引用追溯到已验证 OCCT 面的提示，面列表为空，进解析助手队列，不靠名字猜面。

本阶段**不重写识别算法**，只做输入适配、规则配置与审核分流。

## 2. 数据与执行链路

```
unified-manufacturing-package.json
  ├─ nativeDesignFeatures (CATIA 设计树)
  ├─ pmiAnnotations.geometryRefs → geometryIds
  └─ geometryFeatures.engines.OCCT_STEP.faceId
            │
            ▼  config/native-feature-hints.json（可配置规则）
native-design-hints.json
            │  放入 OCCT job 目录
            ▼
analyze.py → GeometryContext(..., native_hints=...)
            │  snapshot["nativeDesignHints"]
            ▼
recognition-worker/worker.mjs → ctx.nativeHints()
            │  与 ctx.faces() / ctx.primitives() 等 OCCT 能力并列
            ▼
可配置 JS 识别算法（候选码 + 几何确认 + diagnostics）
            │
            ▼
无面证据项 → recognition-review-queue.json → 解析助手/工艺员
```

## 3. 实现内容

### 3.1 可配置规则库

`services/catia-parser/config/native-feature-hints.json` 定义设计特征类别到加工特征候选码的映射，每类带 `confidence`、`requiresGeometryConfirmation` 与说明。当前覆盖 `shaft / groove / chamfer / fillet / hole / pocket / thread / tap / pattern / pad` 十类。

规则可通过 `recognize --rules <自定义 JSON>` 覆盖；改规则不需要改代码，也不影响 OCCT 识别逻辑。

### 3.2 提示构建器

`app/recognition/native_hints.py` 从统一数据包构建提示：

- 用 PMI 的显式 `feature` / `nativeFeature` 引用匹配 CATIA 设计特征名；只有显式引用才能贡献面证据。
- 面链路：`PMI.nativeRef → geometryIds → geometryFeatures.engines.OCCT_STEP.faceId`，并要求该映射状态为 `LINKED`。
- 自由文本 `raw` 提及只记录 PMI id 并注明「未采信为面证据」，不写 `faceIds`，避免把路径字符串误当几何证明。
- 提示状态：`EVIDENCE_LINKED`（全链路可追溯）/ `PMI_REFERENCED_NO_FACE`（有引用无面）/ `CATEGORY_ONLY`（仅类别线索）。

### 3.3 引擎输入适配（最小侵入）

- `feature_engine.GeometryContext` 新增可选参数 `native_hints`；仅在收到合法 bundle 时向快照追加 `nativeDesignHints`，**默认不新增字段**，已有发布计划的 snapshot hash 不变。
- `analyze.py` 从 job 目录可选读取 `native-design-hints.json`；文件缺失、格式错误、schemaVersion 不符时静默忽略，旧 job 行为完全不变。
- `recognition-worker/worker.mjs` 增加受控 API `ctx.nativeHints()`，返回冻结的提示 bundle；`geometry-api.json` 同步登记。算法通过它读取 CATIA 侧输入，与 `ctx.faces()` 等 OCCT 能力并列使用。
- `app/recognition/adapter.py` 提供校验、加载与快照注入；损坏文件不会进入引擎。

### 3.4 CLI 与解析助手

```
python -m app.main recognize \
  --package backend/target/catia-fusion/A092-0003/unified-manufacturing-package.json \
  --out backend/target/catia-recognition/A092-0003
```

产出：

- `native-design-hints.json`：完整提示包，直接复制到 OCCT job 目录即生效。
- `recognition-review-queue.json`：待解析助手/工艺员确认的条目及原因。

## 4. 实测结果（A092-0003 活塞杆）

| 项目 | 结果 |
|---|---|
| CATIA 原生设计特征 | 26 条，全部生成提示 |
| 有可追溯面证据（`EVIDENCE_LINKED`） | 2 条（阵列、回转体），面 ID 全部来自已验证 OCCT 面 |
| 有 PMI 引用但无面证据 | 3 条，面列表为空 |
| 仅类别线索（`CATEGORY_ONLY`） | 21 条，面列表为空 |
| 解析助手队列 | 24 条，附原因与处理路由 |
| 类别分布 | 圆角 18 / 倒角 5 / 回转体 1 / 旋转槽 1 / 阵列 1 |
| 真实 job 注入 | 213 个几何面、26 条提示进入快照，识别仍产出 210 个加工特征 |
| 原 job 目录 | 零写入（全部在工作副本执行） |

真实链路验证：在 `cad-analysis/.../7278a010...` 的工作副本上执行 `analyze`，`snapshot-with-hints.json` 中确认 `nativeDesignHints.hints` 为 26 条，`result.json` 的 213 面 / 210 特征与基线一致。

## 5. 验收

| 验收项 | 结果 |
|---|---|
| `tests/smoke_recognition.py`（规则、不伪造、注入、Node worker 实跑、引擎主链路） | 20/20 通过 |
| `tests/verify_engine_injection.py`（真实 STEP job 工作副本） | 通过，源文件未改动 |
| `backend/cad-analysis/test_feature_engine.py`（既有引擎回归） | 19 项通过，1 项跳过（环境） |
| `tests/smoke_semantics.py` / `tests/smoke_fusion.py` | 各 17/17 通过 |
| 解析服务 `8710` 健康检查 | `ok`，工作副本残留 0 |

Node worker 实跑使用两个示例算法：一个读取 `ctx.nativeHints()` 与 `ctx.faces()` 并交叉输出原生特征名 + OCCT 面 ID；另一个通过 `run_plan` 主链路，输出由「提示面证据 ∩ 当前面集合」决定的 diagnostics。两者均通过，证明可配置算法确实能同时消费两类输入。

## 6. 边界与后续

- 原生特征多数没有独立 PMI 引用（本样件 21/26），因此面级证据覆盖率低是**数据事实**，不是算法缺陷；需要更细的 CATIA 引用接口（当前 R20 的 `GetSurfaces` 只能拿到标注引用的面）或人工确认。
- `ctx.nativeHints()` 是新 API：旧版 worker 不含该 API，调用它的算法会执行失败；发布计划需与 worker 版本配套。
- 提示只给候选码与证据，不自动改变加工特征归属；后续若要让算法按提示重排候选优先级，需在算法配置中显式声明，并经迁移验收流程发布。
- 阶段七（内网部署与稳定性测试）将处理解析节点管理、多任务排队、降级解析、异常恢复与权限控制。

## 7. 相关文件

- 规则：`services/catia-parser/config/native-feature-hints.json`
- 实现：`app/recognition/native_hints.py`、`app/recognition/adapter.py`
- 引擎适配：`backend/cad-analysis/feature_engine.py`、`backend/cad-analysis/analyze.py`
- Worker API：`backend/cad-analysis/recognition-worker/worker.mjs`、`geometry-api.json`
- CLI：`services/catia-parser/app/main.py`（`recognize`）
- 验收：`tests/smoke_recognition.py`、`tests/verify_engine_injection.py`
- 产物：`backend/target/catia-recognition/A092-0003/native-design-hints.json`、`recognition-review-queue.json`、`job-verification/snapshot-with-hints.json`
