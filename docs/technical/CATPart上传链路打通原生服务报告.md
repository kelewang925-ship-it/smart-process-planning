# CATPart 上传链路打通 CATIA 原生服务报告

## 背景

上传 CATPart 时前端报 503：

```
CATIA_UNAVAILABLE: 服务端尚未配置 PyCATIA / CATIA V5 或独立转换器。
```

定位结果：这个错误来自前端 `localCadAnalysis.js` 的 `catpartEnabled` 开关，它只认两个老配置——`CAD_ANALYSIS_CATIA_ENABLED`（本机 PyCATIA→STEP）或 `CAD_CATPART_CONVERTER`（独立转换器）。而阶段一～七建成的 8710 CATIA 原生解析服务是独立 FastAPI 服务，前端源码里**零引用**，所以即使 CATIA 已安装、8710 服务连着 CATIA，上传仍被老链路拦下。

## 改造方案

不替换 OCCT，做双引擎串联：

```
上传 CATPart
  → 前端提交 parse 任务到 8710（原生 COM 读 PMI/特征树/材料/语义）
  → 8710 同时导出 input.step（工作副本，原文件只读）
  → 前端把 native-model.json + input.step 落进作业目录
  → OCCT 照常解析 STEP → result.json / model.glb / 几何 / 加工特征
  → result.json 挂载 catiaNative 节点
```

关键点：

- **独立 outDir**：8710 的工作副本文件名就是 `source.CATPart`，若 `outDir` 指向原始件目录会触发 `SameFileError`。前端把产物写到作业目录下的 `native/` 子目录，再复制需要的产物到作业目录。
- **STEP 导出不阻断原生数据**：`handle_parse` 采集后调用 `export_data`，失败只往 `native-model.json` 追加 `STEP_EXPORT_FAILED` issue，原生 PMI/设计数据仍然返回。
- **原文件只读**：导出的是 CATIA 打开的工作副本，收尾校验原始件 sha256 未变。
- **重解析不重复调 CATIA**：重解析时输入已是 STEP，直接复用作业目录里已存的 `native-model.json`。
- **兼容老链路**：`catpartEnabled = catiaEnabled || externalConverter || nativeClient`，未配置 `CAD_NATIVE_CATIA_URL` 时行为完全不变。

## 改动文件

| 文件 | 改动 |
|---|---|
| `services/catia-parser/app/handlers.py` | 新增 `_export_step`；`handle_parse` 导出 `input.step`，产物列表与 `stepExported` 标记 |
| `services/catia-parser/app/api/routes.py` | 产物白名单加入 `input.step`，STEP 用 `application/octet-stream` |
| `frontend/src/api/cad/localCadAnalysis.js` | 新增 `createNativeCatiaClient`（提交/轮询/拉产物）；`catpartEnabled` 纳入原生服务；`execute` CATPART 分支优先走原生；`result.json` 挂 `catiaNative` |
| `frontend/vite.config.js` | 传入 `nativeCatiaUrl` |
| `frontend/.env.local` / `.env.example` | 新增 `CAD_NATIVE_CATIA_URL` |

## 配置

在 `frontend/.env.local`：

```
CAD_NATIVE_CATIA_URL=http://127.0.0.1:8710
```

重启前端即可。8710 服务需以 `--launch` 模式启动（或在同机启动已授权 CATIA）：

```bash
cd services/catia-parser
../../.venv-cad/Scripts/python.exe -m app.main serve --port 8710 --launch
```

不配置该变量时，上传行为回到改造前（仍按 `CAD_ANALYSIS_CATIA_ENABLED` / `CAD_CATPART_CONVERTER` 判定）。

## 验收结果

### 端到端上传（`tests/smoke_upload_e2e.mjs`）：14/14

用真实 `A092-0003huosaigan.CATPart` 走完整 `intake → start → 解析 → 产物` 流程：

| 检查项 | 结果 |
|---|---|
| CATPart 上传开关 | 原报错消除，`catpartEnabled=true` |
| 建档 / 待解析 / 启动 | 全部通过 |
| 原生服务导出的 STEP 落到作业目录 | `ISO-10303-21` 头，881 KB |
| 原生模型落盘 | `native-model.json` 250 KB |
| 结果挂载 `catiaNative` | 通过 |
| 原生 PMI 随结果返回 | 40 条标注 |
| 原生制造语义随结果返回 | 40 条实体 |
| OCCT 几何链路仍产出 | geometry + features 均非空 |
| `model.glb` / 结果哈希 | 正常 |

### 回归

| 测试 | 结果 |
|---|---|
| `smoke_service.py` | 13/13 |
| `smoke_semantics.py` | 17/17 |
| `smoke_fusion.py` | 17/17 |
| `smoke_recognition.py` | 20/20 |
| `smoke_stability.py` | 22/22 |
| `smoke_stability_http.py` | 9/9 |
| 前端 `localCadIntake` / `localPermissions` 单测 | 8 通过 1 跳过 |

## 边界

- 8710 服务未完成前，前端会轮询最多 360 秒；超时报 `CATIA_NATIVE_FAILED`，不会静默降级到丢 PMI 的老链路。
- 依赖 8710 服务在线且 CATIA COM 可达；服务 `degraded` 时任务会失败，需检查 `GET /v1/health`。
- 该链路在 Windows + CATIA V5 环境验证（本机 R20）；无 CATIA 的环境应改用独立转换器配置。
- `catiaNative` 是挂在 `result.json` 上的补充节点，不参与 OCCT 几何判定，也不改变审核/归档的现有契约。

## 补充：PMI 为什么“识别不出来”，以及审核页的数据来源（2026-12-07 复查）

### 现象

上传 `A092-0003huosaigan.CATPart` 后，原生服务成功读到了 40 条 PMI，但审核页面上看不到任何制造标注。

### 原因（两层，都不在 PMI 解析本身）

1. **导出的 STEP 不含标注实体。** V5R20 `ExportData(..., 'stp')` 默认只写几何，不写 FTA 标注。实测本服务导出的 `input.step`（881 KB）里
   `ANNOTATION` / `DRAUGHTING` / `GEOMETRIC_TOLERANCE` 计数全为 0；而右侧设计对话里那份 3.6 MB、AP203 Edition 2 的 `.stp` 有 39 条 `ANNOTATION`。
   所以 `result.pmi.annotations` 必然是 0 —— 这不是解析失败，是 STEP 协议与导出配置的限制。
2. **审核页只认 `recognitionFolder`。** 页面读 `job.recognitionFolder.pmi`（CATIA 制造标注）；改造前只有 `inputKind === 'CATIA_FOLDER'`
   才会产出 `recognitionFolder`，CATPart 上传不走这条分支，于是原生 40 条 PMI 虽已写进 `result.catiaNative`，页面却拿不到。

### 处理

- 新增 `frontend/src/api/cad/nativeRecognition.js`：把 `native-model.json` 映射成审核页认识的识别文件夹契约
  （`partNumber` / `partName` / `features` / `pmi` / `requirements` / `schemaVersion: CATIA_COM_NATIVE`），
  精度按 12 位有效数字归一（避免 `0.030000000000000002`），不猜 Ra/Rz，不编上下偏差。
- `localCadAnalysis.js` 的作业详情响应在 CATPart 作业上挂 `recognitionFolder`（读磁盘上的 `native-model.json`），
  已完成的旧作业重新打开即可生效，无需重新解析。
- 部分没有标注的零件也会产出文件夹（`pmi: []`），避免连特征树与材料一起丢掉。

### 复查结论（本机实测）

| 项 | 结果 |
|---|---|
| 原生 PMI | 40 条（尺寸 17 / 粗糙度 10 / 基准 1 / 基准系 2 / 文本 3 / 形位公差 7） |
| 原生特征 | 26 个（`PartBody/旋转体.*`） |
| 材料与工艺要求 | `Steel / 1Cr11Ni2W2MoV`、`HRC35~44`、镀铬与钝化、磁力探伤 |
| 页面契约 | `GET /api/v1/cad-analysis/jobs/<id>` → `recognitionFolder.pmi` 40 条 |
| STEP PMI | 0 条（预期，见上）；底部标签显示“STEP PMI · 0（CATIA 原生 40 条）”指明来源 |

### 仍然存在的边界

- 原生 PMI 的几何引用是 `零件几何体/旋转体.N/面` 这类 CATIA 标签，与 OCCT 的 `GEOMETRY_FACE_NNN` 不是同一套 ID，
  因此 PMI 与三维面高亮尚未自动关联（需要在阶段五面级配对上补 CATIA 标签 → STEP 面签名）。
- 第 3 步预览链路同样走原生服务；原生导出的 STEP 已用 OCCT 复核可读（213 面 / 11922 三角形，GLB 421 KB）。

### 补充二：列表为什么还是空的（2026-12-07 二次复查）

第一次修复只把原生数据挂进了 `recognitionFolder`，页头“PMI 40 条”读的是 `folderData.pmi.length`（所以有数），
但**真正的列表渲染只认 `result.pmi.annotations`（STEP 侧）**——CATIA 原生标注当时仅用于“按名称补值”，
STEP 为 0 条时面板自然显示“未读取到”，标签页里也只有一句“CATIA 制造标注 40 条”的计数，没有列表。

处理：

- 新增 `frontend/src/features/cad-analysis/CatiaAnnotations.jsx`：原生标注的列表块与完整表格
  （编号 / 类型 / 名称 / 数值·公差 / 关联设计特征 / 几何关联），类型中文名来自 CATIA `FTA_*` 的字典，不推断。
- 右侧「制造要求」面板在 STEP 侧为空时显示 `CATIA 原生标注 40 条` 分组统计 + 前 6 条 + “查看全部”。
- 底部新增「CATIA 制造标注 · 40」标签页（完整可分页表格），并说明 STEP 侧为 0 的原因。
- 粗糙度只显示原值并标注“参数名未开放”，形位公差无公差带时写“未读取到公差带”，尺寸无公差写“未注公差”。
- 单测 `CatiaAnnotations.test.js` 3 条通过。

实测同一作业：制造要求 46 行（40 条标注 + 材料/热处理 3 条 + 表面处理/技术注释等 6 条），来源全部为 CATIA。
