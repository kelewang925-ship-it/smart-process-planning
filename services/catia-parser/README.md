# catia-parser · CATIA V5 原生解析服务

《升级 CATIA 解析方案》的阶段一～七实现：在本机通过 CATIA V5 COM Automation 读取原生设计信息与 PMI，把 PMI 规范化为制造语义实体，与 OCCT 几何结果融合成统一零件制造数据包，把 CATIA 原生设计特征作为可配置加工特征识别引擎的第二路输入，并完成服务稳定性测试（阶段七仅测试，不含内网部署）。前端上传 CATPart 的链路已接入本服务，原生 PMI 与几何解析双引擎串联。

**只读。** 不保存模型、不修改原始 CATPart；任务只打开工作副本，收尾校验原始件 sha256 未变，自己打开的文档会在任务结束后关闭。

## 与现有链路的关系

```
CATPart ──► CATIA ExportData ──► STEP ──► OCCT ──► 几何/面号/GLB/识别    （现有，backend/cad-analysis）
CATPart ──► 本服务 COM 直读 ──► 原生特征树/PMI/几何引用                   （新增，本目录）
```

本服务**不替换** `analyze.py`，也不接管几何解析。几何仍然只能走 STEP：OCCT 读不了 CATPart 二进制，CATIA COM 返回的是 CATIA 自己的 BRep 对象。本服务负责的是 STEP 里拿不到的那部分信息。

### 前端上传链路（已打通）

`frontend/.env.local` 配置 `CAD_NATIVE_CATIA_URL=http://127.0.0.1:8710` 后，上传 CATPart 会：

1. 提交 `parse` 任务到本服务（原生 COM 读 PMI/设计数据/语义）；
2. 本服务在采集后顺带导出 `input.step`（工作副本，原文件只读）；
3. 前端把 `native-model.json` + `input.step` 落进作业目录，OCCT 照常产出 `result.json` / `model.glb`；
4. `result.json` 额外挂 `catiaNative` 节点（原生 PMI、特征树、设计数据、制造语义）。

不配置该变量时，上传行为回到改造前（`CAD_ANALYSIS_CATIA_ENABLED` / `CAD_CATPART_CONVERTER`），前端仍会报 `CATIA_UNAVAILABLE`。服务 `parse` 任务的产物现在包含 `native-model.json` 与 `input.step`。

## 用法

```bash
python -m app.main env                 # 检测连接与 CATIA 版本
python -m app.main probe --part <CATPart> --out <目录>            # 复用已开 CATIA
python -m app.main probe --part <CATPart> --out <目录> --launch   # 允许拉起 CATIA
python -m app.main probe --part <任意路径> --attach               # 用当前已打开的文档
python -m app.main parse --part <CATPart> --out <目录> --attach --keep-open   # 产出 native-model.json

# 阶段五前置：面级配对
python -m app.fusion.step_faces <STEP> --out <faces.json>         # STEP → 面签名
python -m app.main match --native <native-model.json> --faces <faces.json> --out <目录>

# 阶段四：生成统一 PMI 制造语义模型（可只传 --native，不接几何关联）
python -m app.main semantics --native <native-model.json> --match <face-match-report.json> --out <目录>

# 阶段五：融合成统一零件制造数据包（各输入均可选，只给 --native 也能降级产出）
python -m app.main fuse --native <native-model.json> --semantic <semantic-model.json> \
  --faces <faces.json> --match <face-match-report.json> --occt <occt-result.json> --out <目录>

# 阶段六：生成原生设计提示，放入 OCCT job 目录后识别引擎即可读到
python -m app.main recognize --package <unified-manufacturing-package.json> --out <目录>
# 自定义规则（缺省 config/native-feature-hints.json）
python -m app.main recognize --package <数据包> --rules <自定义规则.json> --out <目录>
```

## HTTP 服务（阶段二）

```bash
python -m app.main serve --port 8710
# 无人工值守的专用节点：允许服务拉起 CATIA 并受控重启自建实例
python -m app.main serve --host 0.0.0.0 --port 8710 --launch --allow-restart
```

**必须用 1 个进程**：单 worker 线程持有唯一的 STA COM 连接，多进程会互抢 CATIA。

| 方法 | 路径 | 说明 |
|---|---|---|
| `POST` | `/v1/jobs` | 提交任务，返回 202 + `jobId`。`kind`: `parse` / `probe` / `session` |
| `GET` | `/v1/jobs?limit=20` | 任务列表（最新在前） |
| `GET` | `/v1/jobs/{id}` | 任务状态与结果摘要；`state` 为终态后可读 `result` / `error` |
| `POST` | `/v1/jobs/{id}/cancel` | 取消排队中的任务；运行中的任务只置取消标记，等 COM 调用返回 |
| `GET` | `/v1/jobs/{id}/artifacts/{name}` | 下载 `native-model.json` / `capability-report.json` / `pmi-native.json` / `job.json` |
| `GET` | `/v1/health` | worker 状态、会话状态缓存、计数器和运行时长 |
| `GET` | `/v1/capabilities` | 最近一次成功的 `probe` 结果；没有则 404 |

提交示例：

```bash
curl -X POST http://127.0.0.1:8710/v1/jobs \
  -H 'Content-Type: application/json' \
  -d '{"kind":"parse","sourcePath":"D:/projectCode/smart-process-planning/CATPart/A092-0003huosaigan.CATPart"}'
```

配置走 `CATIA_PARSER_*` 环境变量：`HOST`、`PORT`、`JOB_DIR`、`LAUNCH`、`ALLOW_RESTART`、`KEEP_DOCUMENTS`、`MAX_QUEUE`、`TIMEOUT_SEC`、`MAX_ATTEMPTS`、`PROBE_INTERVAL_SEC`。默认只复用已开 CATIA，不拉起、不重启。

验收脚本（服务启动后另开终端）：

```bash
python tests/smoke_service.py
python tests/smoke_failure.py                    # 异常路径：超时/恢复/源文件缺失
python tests/smoke_stability_http.py             # 阶段七：批量排队、FIFO、并发=1
python tests/smoke_stability_http.py --with-parse  # 阶段七：真实 parse 阻塞队列 + 排队取消
```

产物：

| 命令 | 文件 | 内容 |
|---|---|---|
| `probe` | `capability-report.json` | 环境、CATIA release、能力矩阵、特征树/参数/关系概览、问题清单 |
| `probe` | `pmi-native.json` | AnnotationSet 列表、每条标注的类型/超类/字段、关联几何引用、各接口调用成功率 |
| `parse` | `native-model.json` | 阶段三/四的稳定契约：`designData`（参数值+草图+材料+工艺注释+零件属性）+ 设计特征树 + PMI，供下游消费 |
| `parse` | `input.step` | 采集后由工作副本导出的 STEP，供 OCCT 几何链路消费；导出失败不阻断原生模型 |
| `step_faces` | `faces.json` | 每个面的类型/面积/形心/包围盒/直径/轴向，配对用的指纹库 |
| `match` | `face-match-report.json` | 每条标注的候选面组、命中的证据通道、可匹配率 |
| `semantics` | `semantic-model.json` | 阶段四：40 条统一 PMI 语义实体（类型/值/公差/基准/几何面/验证状态） |
| `fuse` | `unified-manufacturing-package.json` | 阶段五：12 模块的统一零件制造数据包（双引擎来源/几何映射/冲突/交叉验证） |
| `recognize` | `native-design-hints.json` | 阶段六：原生设计特征候选提示 + 可追溯面证据，复制到 OCCT job 目录即生效 |
| `recognize` | `recognition-review-queue.json` | 阶段六：无面证据/无候选码的待确认项，交解析助手/工艺员 |

验收脚本：

```bash
python tests/smoke_semantics.py     # 离线，不依赖 CATIA：17 项语义验收
python tests/smoke_fusion.py        # 离线：17 项数据融合验收
python tests/smoke_recognition.py   # 离线：20 项双引擎输入验收（含 Node worker 实跑）
python tests/smoke_stability.py     # 离线：22 项队列稳定性验收（无需 CATIA/服务）
node tests/smoke_upload_e2e.mjs     # 端到端：真实 CATPart 上传 → 原生服务 → OCCT（需服务在线）
python tests/verify_engine_injection.py --job <OCCT job 目录> \
  --hints <native-design-hints.json> --out <工作副本目录>   # 真实 STEP 工作副本，不写源目录
```

实测结果与踩坑记录见：

- `docs/technical/CATIA原生解析能力探测报告.md`（阶段一：能力边界）
- `docs/technical/CATIA解析服务阶段二报告.md`（阶段二：服务架构、异常恢复、验收 18/18）
- `docs/technical/CATIA原生设计数据解析阶段三报告.md`（阶段三：参数值/草图/材料牌号/工艺注释，验收 13/13）
- `docs/technical/CATIA原生PMI制造语义解析阶段四报告.md`（阶段四：语义映射/公差/基准/几何关联，验收 17/17）
- `docs/technical/CATIA面级配对原型报告.md`（阶段五前置：可匹配率 25%，尺寸类 58.8%）
- `docs/technical/CATIA与OCCT数据融合阶段五报告.md`（阶段五：12 模块数据包/面映射/冲突/交叉验证，验收 17/17）
- `docs/technical/CATIA原生特征与OCCT融合识别阶段六报告.md`（阶段六：可配置提示/双引擎输入/解析助手分流，验收 20/20）
- `docs/technical/CATIA解析服务稳定性测试阶段七报告.md`（阶段七：排队/取消/重试/恢复稳定性测试，离线 22/22 + 在线 15/15；不含内网部署）
- `docs/technical/CATPart上传链路打通原生服务报告.md`（前端上传接入 8710：双引擎串联、STEP 导出、catiaNative 挂载，端到端 14/14）

## `designData` 结构（阶段三）

`native-model.json` 的 `designData` 节点：

```json
{
  "parameters":    { "count": 318, "parameters": [{"name", "value", "valueAsString", "unit", "owner"}], "ownerCounts": {} },
  "sketches":      { "count": 2, "sketches": [{"name", "geometry": [], "constraints": [], "dimensionCount": 26}] },
  "featureTree":   { "bodies": [{"name", "shapes": [{"name", "kind", "sketch"}]}] },
  "material":      { "density": 7860, "grade": "1Cr11Ni2W2MoV/GJB2294-1995", "heatTreatment": [], "surfaceTreatment": [] },
  "notes":         { "notes": {}, "count": 5 },
  "attributes":    { "attributes": {}, "count": 10 },
  "geometryRefs":  { "userSurfaces": null, "userSurfaceCount": 29, "axisSystems": [] },
  "issues": []
}
```

V5R20 上的读取边界：

- `UserSurfaces.Item()` 抛 COM 错误，只能读 count；`userSurfaces=null` 表示"无法枚举"而非"没有曲面"。
- `Part.MaterialManager` / `Document.Materials` 不可达；材料牌号与工艺要求来自字符串参数——`属性\材料牌号` 常为空，真实值在 `零件注释\材料标准`。
- `Shape` 没有 `Type` 属性，`kind` 从名称前缀推断；`sketch` 走裸 COM `shape.com_object.Sketch.Name`。
- `Constraint.Dimension` 只对尺寸约束有效，几何约束抛错属常态，不记为 issue。
- `SPAWorkbench` 的 `GetMeasurable` 在 R20 上取不到，几何测量不可用（不阻塞其他能力）。

## 关键实现说明

### 1. 绕过 pycatia 未实现的 `get_surfaces`

`pycatia` 0.10.1 的 `Annotation.get_surfaces()` 是空壳（方法体只有一句直通调用，注释承认 Python 无法构造 VARIANT 数组）。"标注挂在哪个面"是本系统最需要的信息，所以 `app/core/vba.py` 用 `SystemService.Evaluate` 执行 VBA，在 CATIA 进程内调用 `GetSurfaces` 取回 SAFEARRAY。

VBA 里有三处必踩的坑（都在 `app/core/vba.py` 顶部注释里留了记录）：

1. 数组必须 `Dim arr() As Variant`；写成 `Dim arr` + `ReDim` 时 `GetSurfaces` 不报错但回填空值。
2. `For i = 0 To n - 1` 会让内存宏编译失败，且报错说的是"未知宏函数"，指向函数名而非语法。
3. `GetSurfaces` 回填的是字符串（`零件/零件几何体/旋转体.1/面`），元素上不能调 `.Name`。

`DimensionLimit.Limits` 同样是 out 参数，也走这条桥。未标上下偏差的尺寸会让 `Limits` 直接抛错，这是常态（图纸走 GB/T 1804 一般公差），记为 `limitsSpecified: false`，不算缺陷。

读不到时返回 `(None, 错误)`，写入 `geometryRefsIssue`，不伪造空数组。

### 2. 能力用实测判定，不用版本推断冒充

`app/core/capability.py` 里只有三类结论：

- `basis=observed`：本次真的调用成功了多少次、失败多少次、首个错误是什么
- `basis=version`：明确来自 pycatia 源码 `release_check` 的版本门槛（29 / 32）
- `basis=user_confirmed`：工位上人工确认过的事实（如 R20 无 AP242 协议）
- `basis=verify_required`：尚未验证，不预设答案（目前只剩图形折线导出一项）

### 3. 关文档的规矩

`Documents.Open` 对已打开的文件会返回同一文档对象。用打开前后 `Documents.Count` 判断 `wasAlreadyOpen`，只关闭自己打开的文档，避免关掉用户在用的窗口。

## 已知限制（阶段一视角）

- 只支持 CATPart；CATProduct 装配需要单独设计（多实例路径、位置变换）。
- 几何引用在 R20 上只到**特征级**（`旋转体.1/面`），同一特征下多个面无法区分；
  `GetNbrOfGeometricalComponent` / `GetGeometricalComponentName` 需要 release≥32（V5-6R2022），
  `Part.FindObject` 在 R20 不存在，所以 label 无法反查回对象。
- 与 OCCT 面号的映射已由阶段五前置原型跑通：按类型/半径/轴向/面积/形心打分，唯一匹配率 25%、尺寸类 58.8%；歧义项在 `semantic-model.json` 里保留候选，不强行绑定。正式冲突处理留给阶段五。
- CATIA 是单实例 STA COM，服务用**单 worker 线程 + 任务队列**串行执行，并发恒为 1；
  uvicorn 也必须是 1 个进程。`--workers > 1` 会让多个进程抢同一个 CATIA，禁止使用。
- 图形标注（箭头、折线、符号）没有折线导出接口，需要自行重建或沿用 STEP 侧的图形 PMI。

## `manufacturingSemantics` 结构（阶段四）

`semantic-model.json` / `native-model.json` 的语义节点：

```json
{
  "schemaVersion": "langworld.pmi-semantics/v1",
  "summary": { "entities": 40, "byType": {}, "withValue": 34,
               "withSpecifiedTolerance": 23, "withGeometryFaces": 10 },
  "entities": [{
    "id": "PMI_001", "nativeId": "标注集.1:1", "nativeName": "尺寸.3",
    "type": "DIMENSION", "subType": "LINEAR_DIMENSION",
    "value": 15.0, "unit": "mm",
    "tolerance": { "nominal": 15.0, "lowerDeviation": null, "upperDeviation": null,
                   "limitsSpecified": false, "status": "NOT_SPECIFIED" },
    "datums": [], "geometryRefs": [], "geometryFaces": [],
    "source": { "engine": "CATIA_COM", "method": "NATIVE_SEMANTIC", "nativeReference": "尺寸.3" },
    "validation": { "crossChecked": false, "status": "PENDING_CROSS_CHECK",
                    "semanticStatus": "NOT_SPECIFIED" }
  }]
}
```

关键原则：`NOT_SPECIFIED / null / AMBIGUOUS` 表示真实边界，**不把缺失伪装成已解析**。未标上下偏差的尺寸不推断 h6/js7，粗糙度不猜 Ra/Rz，歧义配对不写 `geometryFaces`。

## 统一零件制造数据包（阶段五）

`unified-manufacturing-package.json` 包含 12 个模块：`sourceFile`、`parseEngines`、`nativeDesignFeatures`、`designParameters`、`geometryFeatures`、`manufacturingFeatures`、`pmiAnnotations`、`geometryMappings`、`materialInformation`、`dataConflicts`、`unresolvedItems`、`validationResults`。

- 统一面 ID `GEOMETRY_FACE_NNN`；两套引擎的面编号按**几何签名验证**后对齐（kind + area），不按顺序硬绑。
- 一个统一面可挂多个引擎 ID；一个加工特征可对应多个面（STEP 拆面），支持一对多/多对一。
- PMI 通过共享几何面反查 `manufacturingFeatureIds`；歧义项不写 `geometryIds`，进 `unresolvedItems`。
- `dataConflicts.severity=error` 仅用于真实的尺寸-几何冲突（容差 0.05mm），不自动改值；面 ID 不对齐标 warning 并保持独立。

## 原生设计提示（阶段六）

`native-design-hints.json` 放到 OCCT job 目录后，`analyze.py` 会把它注入 `GeometryContext` 快照的 `nativeDesignHints` 字段；可配置算法通过 `ctx.nativeHints()` 读取，与 `ctx.faces()` 等 OCCT 能力并列使用。没有该文件时快照字段不存在，旧 job 行为与 hash 不变。

```json
{
  "schemaVersion": "1.0",
  "source": {"unifiedPackageHash": "...", "rulesHash": "..."},
  "policy": {"designFeatureIsEvidenceOnly": true, "geometryConfirmationRequired": true},
  "hints": [{
    "id": "NH_001", "nativeFeatureId": "倒角.4", "nativeKind": "chamfer",
    "candidateCodes": ["SHAFT_EDGE_CHAMFER"], "confidence": 0.8,
    "status": "CATEGORY_ONLY", "requiresGeometryConfirmation": true,
    "evidence": {"pmiIds": [], "geometryIds": [], "faceIds": [], "manufacturingFeatureIds": []}
  }],
  "summary": {"nativeFeatureCount": 26, "linked": 2, "reviewCount": 24},
  "reviewQueue": []
}
```

关键原则：提示只给候选码与可追溯证据，**不覆盖 OCCT 几何判定**；`EVIDENCE_LINKED` 之外的项 `faceIds` 为空，进 `recognition-review-queue.json` 交解析助手。规则在 `config/native-feature-hints.json`，改规则不需要改算法或引擎代码。

## 环境

- Windows + 已安装并至少登录过一次的 CATIA V5（本机实测为 V5R20，`D:\Program Files\CATIA V5\R20`）
- Python 3.10+，`pip install -r requirements.txt`
- CATIA 必须在**同一个登录会话**中运行，服务化部署需使用交互式会话账户，不能用 Session 0 的 Windows 服务
