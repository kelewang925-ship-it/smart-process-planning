# CATIA 双引擎融合 V2 · S1.1 补充验收 + S2 原生能力探测阶段报告

> 阶段：S1.1（补充修复与业务门禁）+ S2（CATIA 原生接口能力实机探测）
> 审查基线：`main` / `d9779a6`；本次改动全部未提交
> 日期：2026-12-08
> 结论一句话：**S1.1 七项已落地并有可复核用例；S2 在真机 CATIA V5R20 上把"面可选中、可测、可签名，PMI 可读语义、不可回建面引用，STEP 只有 AP203 且不带 PMI"这几件事测实了，业务链路第一次真正跑通一圈（含归档与工艺规划输入）。融合本身仍未开始，`DUAL_SOURCE` 仍是 `fusionStatus=NOT_STARTED`。**

---

## 0. 先看结论

1. **S1.1 七项全部修复，且都没有靠删断言过关**：证据校验改为"按是否登记判定"，删除/篡改/损坏三种破坏全部拦下；重解析先校验后复制，堵住"重算 Hash 洗白"。状态拆成 `engineMode` / `fusionStatus` / `completion` / `dataReadiness` 四个字段，双源到齐只报 `DUAL_SOURCE + NOT_STARTED`。
2. **旧识别包不再冒充 COM 采集**：`CATIA_COM` / `CATIA_FOLDER` / `STEP` 三种来源各自保留原始证据与语义，旧包的 `tolerance.mode/fit/fallback_standard`、`placement`、`datum_labels` 原样透传，不替图纸下"上限/下限"的结论。
3. **原生 PMI 身份与展示序号分离**：业务身份改为 `标注集名/标注名`（实测形如 `标注集.1/尺寸.3`），展示序号 `N-001` 只用于排序。并补上了此前**只产出、无人消费**的身份门禁：序号身份（不稳定）的要求 id 带作业作用域，换一次解析不可能撞成同一个 id。
4. **`manufacturingModel.test.js` 两个既有零值形位公差缺陷按根因修好**：问题不在断言，而在 `cadResultSnapshot.js` 把"结构化派生显示串"当成了"候选原文"。修后 8/8 通过，断言一条没删。
5. **S2 实机结论**：R20 能按 `Type=面,All` 选中 165 个面、按 `Type=边线,All` 选中 362 条边；`SelectedElement.Reference` 能拿到 745 字符的 BRep 引用名，**且同会话两次搜索一致、关闭重开后一致（10 个样本）**；`SPAWorkbench.GetMeasurable` 能读面积/周长/圆柱半径，**面积单位实测是 m²**；FTA 语义（粗糙度值、公差带、材料条件、基准字母）在 40 条标注上按类型分别可读；但 `CreateReferenceFromBRepName` **对三种书写形式全部失败**，`GetCenter/GetAxis/GetPlane/GetDirection/Volume` 对 Face 全部失败，STEP 只会导出 AP203、PMI 实体计数全为 0。
6. **业务链路第一次真的跑通**：CATPart → COM 采集 → STEP 导出 → OCCT 解析 → PMI 查询 → 人工确认 → 制造数据归档 → 工艺规划输入，全程 `SUCCEEDED`。重解析后原生证据仍在（40 条标注 / 61 个几何引用完全一致），但**整文件 sha256 会变**——原因已定位，不是证据丢失（见 9.4）。
7. **过程中暴露两个真实阻塞，都记录在案**：一是服务侧 Dispatch 拉起的 CATIA 没有选择任何许可证配置，模态框把 COM 调用卡死 6 分钟以上；二是前端 360s 作业期限到点放弃，而服务端 `timeoutSec` 并不会打断已在执行的 COM 调用。这两条都属于"实机环境约束"，需要写进部署前置条件。

---

## 1. 环境与基线事实

| 项目 | 实测值 | 说明 |
|---|---|---|
| 分支 / HEAD | `main` / `d9779a6` | 本次改动未提交、未推送、未合并 |
| Node / npm | v22.23.4 / 10.9.9 | 前端测试与构建可用 |
| Python（测试环境） | `.venv-cad` 3.12.14，pytest 9.2.0，OCP 可导入 | 后端 `backend/cad-analysis` 全量可执行 |
| CATIA 安装路径 | `D:\Program Files\CATIA V5\R20\win_b64\code\bin\CNEXT.exe` | — |
| CATIA 文件版本 | `5.20.0.9268`（FileVersion/ProductVersion 一致） | COM `SystemService.Environ("CATIA_VERSION"/"CATIA_LEVEL"/"CATLICENSES")` 实测**返回空串**，版本只能从 `SystemConfiguration.Release`（=20）和可执行文件取 |
| COM 注册 | `HKLM\SOFTWARE\Classes\CATIA.Application\CLSID = {87fd6f40-e252-11d5-8040-0010b5fa1031}` | `GetActiveObject` 与 `Dispatch` 两条路径都验证过 |
| 原生解析服务 | `http://127.0.0.1:8710`，catia-parser 0.2.0，单实例串行 | 会话策略 `launch=false`（默认只复用已有实例） |
| 样件（工作副本） | `backend/target/s2-probe/2026-12-07/workcopy-A092-0003.CATPart`<br>2,008,659 字节 / sha256 `b6a6e1c6…41b44` | 只读使用；原件未被修改（服务端 `verify_original_untouched` 校验通过） |
| 零件 / 结构 | `A092-0003活塞杆`，`零件几何体`，标注集 1 个（ISO） | 165 面 / 362 边 / 40 条 FTA 标注 |

### 1.1 许可证事件（真实阻塞，已解决）

服务默认 `CATIA_PARSER_LAUNCH=false`，只复用已运行实例。当时本机没有运行中的 CATIA，于是按服务自带开关以 `CATIA_PARSER_LAUNCH=1` 让服务侧 `Dispatch` 拉起实例。该实例起来后**未选择任何许可证配置**，桌面上叠了两个「许可证管理器」模态框：

> 您尚未请求配置或产品许可证。单击"确定"并使用"许可证管理器"对话框选择至少一个配置许可证。

后果是可复核的：会话探活本身成功（`connected=true`、`release=20`，耗时 44.58s），但一打开 CATPart 采集特征，任务就停在「采集设计特征与 PMI」：

```
job bfec8e1a3ed040d2  kind=parse  state=running  durationSec=387.004
progress: 00:38:13 开始执行 / 00:38:26 已打开工作副本：source.CATPart / 00:38:26 采集设计特征与 PMI
```

同一零件历史原生采集只需 **16–24 秒**（`backend/target/cad-analysis/<owner>/<job>/` 里 `source.CATPart` 与 `native-model.json` 的 mtime 差），所以这不是性能问题，是模态框阻塞了 COM。`POST /v1/jobs/{id}/cancel` 也只能返回 `running`——工作线程卡在 COM 调用里，取消不生效，队列被占满。

**处置**：许可证由你本机选配完成后，CATIA 以你手动启动的实例（`launchedByService=false`，当前打开 `Product1.CATProduct`）参与测试，服务按生产默认 `launch=false` 重启。**本次没有关闭、也没有接管你正在使用的任何文档。**

> 结论性要求：实机解析的前置条件是"会话内已选定许可证配置"。这一条应写进部署检查项，不能假定 `Dispatch` 拉起后即可直接解析。

---

## 2. S1.1 补充修复（逐项：问题 → 代码位置 → 验证）

### 2.1 原生证据 Hash 校验漏洞

**问题**：`evidenceFor()` 原先只在 `evidence` 存在时才校验 Hash。已登记的原生证据一旦被删除，校验就被跳过，"有登记但文件没了"和"从未登记"被混为一谈。

**改动**（`frontend/src/api/cad/localCadAnalysis.js`）：

| 位置 | 内容 |
|---|---|
| L138 `verifiedEvidenceBytes()` | 按**是否已登记**判定：`registered = job.artifactHashes?.[key]`；登记过但文件缺失 → `CAD_ASSET_MISSING`；登记过但摘要不符 → `CAD_ASSET_HASH_MISMATCH`；未登记才允许文件不存在 |
| L156 `evidenceFor()` | 改为遍历 `cadEvidenceFiles`，未登记的证据进 `evidenceUnverified` 列表（页面可见），登记却解析不出内容 → `CAD_EVIDENCE_INVALID` |
| L173 `copyVerifiedEvidence()` | 重解析复制前**先校验旧作业证据完整性**，再写入新作业目录。**禁止重新计算 Hash 把被篡改的证据合法化** |
| L572 | `if (!folderMode) await copyVerifiedEvidence(folder, destination, job);` 与 feature `carry` 解耦——没有可携带特征时也照样带原生证据 |
| L634 `readVerifiedResult()` | `result.json` 摘要统一校验，GET 与 review 共用 |

**验证**（`frontend/src/api/cad/cadEvidenceIntegrity.test.js`，8 用例全绿）：

- 已登记证据被删除 → `CAD_ASSET_MISSING`
- 已登记证据被改写/损坏 → `CAD_ASSET_HASH_MISMATCH`
- 旧作业未登记 `native` → 返回 `evidenceUnverified: ['native']`，不误判为篡改
- 篡改后重解析 → 直接拒绝（不给"重算摘要"的机会）
- 正常作业重解析 → 复制过去的证据摘要与旧作业一致

### 2.2 修正解析状态定义

**问题**：双源（CATIA 原生 + OCCT 几何）都在时直接标 `FUSED`，但融合逻辑一行都没写，属于虚报完成度。

**改动**（`localCadAnalysis.js`）：

| 位置 | 内容 |
|---|---|
| L323-326 | `engineMode = native ? 'DUAL_SOURCE' : inputKind === 'CATPART' ? 'GEOMETRY_ONLY' : 'STEP_ONLY'`；`fusionStatus = native ? 'NOT_STARTED' : 'NOT_APPLICABLE'`；`dataReadiness = native ? 'NATIVE_AND_GEOMETRY' : 'GEOMETRY_ONLY'` |
| L275-278 | 部分成功分支：`NATIVE_ONLY` / `FAILED` 各自独立的 `fusionStatus` 与 `dataReadiness` |
| L365 | 读取旧作业时把历史 `FUSED` 归一为 `DUAL_SOURCE`，避免老数据继续传播错误状态 |
| `manufacturingModel.js` L120-121 | `source.fusionStatus` / `source.dataReadiness` 进归档，归档后仍能分辨"拿到双源"与"已融合" |

**消费方核对**：页面（`cad-analysis` 视图）、归档快照（`buildCadSnapshot`）、工艺规划输入（`manufacturingPlanningFacts`）三处都改为读新字段；没有再把 `FUSED` 当"可推理"的判据。

### 2.3 CATIA_FOLDER 旧识别包兼容性

**问题**：旧识别包与 COM 现场采集被当成同一种"原生证据"，统一标成 `native-model.json` / `CATIA_NATIVE`，旧包的原始语义被覆盖。

**改动**（`frontend/src/api/cad/cadRequirements.js`）：

| 位置 | 内容 |
|---|---|
| L8 `isCatiaSource()` | `CATIA_COM` / `CATIA_FOLDER` / `CATIA` 统一识别为原生来源 |
| L128 `catiaOrigin()` | COM → 证据指 `native-model.json`；旧包 → 证据指 `pmi.json` |
| L76 `folderAnnotationValues()` | 旧包保留 `tolerance.mode/type/fit/upper/lower/unspecified/fallback_standard` 与 `datum_labels`；单位与尺寸类别保持 `null`，不替图纸补结论 |
| L101 `nativeCandidate(..., method)` | 来源决定方法标记：`CATIA_NATIVE`（COM，再细分 semantic/non-semantic）与 `CATIA_FOLDER_PMI`（旧包） |
| L241-242 | 证据上下文分开：COM 带 `nativeSha256`，旧包带 `folderChecksums` |

**验证**：`cadEvidenceIntegrity.test.js` 的旧包用例断言 `source: 'CATIA_FOLDER'`、证据 `ref: 'pmi.json'`、`rawText` 原样列出、`tolerance.mode/fit/fallback_standard` 未被结构化覆盖；既有 `catia:PMI001` 断言保持不变（旧包校验和不可变，包内编号仍算稳定身份）。

### 2.4 原生 PMI 标识稳定性 + 防止错误继承审核结果

**问题**：`N-001` 这种业务标识依赖标注数组顺序。一旦换一次解析顺序变了，上一次的审核结论会落到另一条标注上。

**改动**：

| 位置 | 内容 |
|---|---|
| `services/catia-parser/app/extractors/pmi.py` L204-208 | 服务端产出 `nativeKey = 标注集名/标注名`、`identityStability = STABLE`（有名字）或 `ORDINAL`（无名） |
| `frontend/src/api/cad/nativeRecognition.js` L84-92 | 展示序号与业务身份分离：`id = N-001`（仅排序）、`nativeId = 标注集/标注名`、`ordinal`；旧产物无 `nativeKey` 时按同规则补出并标 `ORDINAL` |
| `cadRequirements.js` L138-152 | **门禁**：`identityStabilityOf()` 缺字段一律按不稳定处理（fail closed）；稳定身份 → `catia:标注集.1/尺寸.3`（可跨作业沿用）；不稳定身份 → `catia:<jobId>/<序号>`，**换作业不可能撞成同一个 id**。旧识别包因带校验和、包内自带编号，仍按稳定处理 |
| 要求行与证据对象 | 都带 `identityStability` 字段，归档后仍可追溯这条要求当初是"稳定身份"还是"序号身份" |

**验证**：

- `nativeRecognition.test.js`：`nativeId: '标注集.1/尺寸.3'`、`identityStability: 'STABLE'`、`ordinal: 1`；**标注顺序反转后 `nativeId` 集合不变**
- `cadNativeRequirement.test.js` 新增用例：稳定身份在两个作业下 id 一致；把 `nativeId` 摘掉（模拟旧产物）后，id 变成 `catia:JOB-A/…` 且两个作业**不重叠**，且这些行 `identityStability === 'ORDINAL'`
- 实机：40 条标注的 `nativeId` 形如 `标注集.1/尺寸.3`、`标注集.1/粗糙度.2`，重解析后仍是同一批名字

> 作用域说明：`nativeId` 的作用域是"同零件同标注名"，跨零件同名标注（两个零件都有"尺寸.3"）仍会撞。完整跨作业身份（含零件/版本身份）依赖 S3 的零件指纹，本阶段只保证"同为序号身份时不会错误继承"，并在第 13 节列为待办。

### 2.5 manufacturingModel.test.js 两个零值形位公差审核缺陷

**问题**：零值形位公差（如"直线度 0"）在审核时被判为"采用候选却没保留候选原文"。根因**不在测试断言**，而在 `cadResultSnapshot.js`：结构化派生出来的显示串被当成了"候选原文"。

**改动**（`frontend/src/api/cad/cadResultSnapshot.js` L73-79）：

```js
// "保留候选原文"只对真正带原文的候选生效：STEP 结构化候选没有原文...
const sourceText = candidate?.rawText?.trim() || null;
if (status === 'confirmed' && sourceText && sourceText !== value) throw invalid('采用候选时须保留候选原文。');
const recordValue = status === 'confirmed' && !sourceText && reading?.value ? reading.value : value;
```

**验证**：`manufacturingModel.test.js` **8/8 通过**，断言一条未删、验收标准未降低；`cadResultSnapshot.test.js` 20/20 通过。

### 2.6 Python 测试框架、虚拟环境与依赖

- `.venv-cad`（3.12.14）补齐 `pytest 9.2.0`，OCP 可导入；系统中那个 3.13 解释器仍无 pytest，不再作为后端测试入口。
- 后端全量执行结果见第 10 节（`141 passed, 27 skipped, 54 subtests passed`）。

### 2.7 补充业务测试

新增/补强的覆盖点与用例落位：

| 业务场景 | 用例 | 结果 |
|---|---|---|
| 原生证据被删除 | `cadEvidenceIntegrity` — refuses to read a registered evidence file that was deleted | 通过 |
| 原生证据被修改/损坏 | 同上 — rewritten or corrupted | 通过 |
| 篡改证据后重解析 | 同上 — refuses to carry tampered native evidence | 通过 |
| 正常重解析携带 | 同上 — carries verified native evidence | 通过 |
| 旧识别包兼容 | 同上 — 旧包来源/证据/原始字段保留 | 通过 |
| 双源未融合状态 | 同上 — `FUSED`→`DUAL_SOURCE`+`NOT_STARTED` | 通过 |
| 标注顺序反转身份不变 | 同上 / `nativeRecognition` | 通过 |
| 身份门禁（不错误继承） | `cadNativeRequirement` — scopes an unstable native identity to its job | 通过 |
| 部分成功（原生成功、几何缺失） | `cadNativeChain` — refuses to archive a job whose geometry never parsed | 通过 |
| 真实规划输入 | 实机 E2E 归档段 `manufacturingPlanningFacts`（见 9.3） | 实机通过 |
| 未确认关键要求被阻断 | 实机 E2E `review.dimension.blocked`（`CAD_INVALID_REQUIREMENT_REVIEW`） | 实机通过 |

---

## 3. S2 探测：方法、调用对象与原始结果

### 3.1 探测脚本与运行方式

- 脚本：`services/catia-parser/app/s2_probe.py`（正式探测脚本，可重复执行）
- 运行：

```
.venv-cad/Scripts/python.exe -m app.s2_probe \
  --part D:/projectCode/smart-process-planning/backend/target/s2-probe/2026-12-07/workcopy-A092-0003.CATPart \
  --out  D:/projectCode/smart-process-planning/backend/target/s2-probe/2026-12-07
```

- 产物：`s2-probe.json`（本次结果）、`s2-probe-run1.json`（首轮留存，用于对照脚本修正前后的差异）、`export-probe.stp`
- 三路对照的具体做法：
  - **pycatia**（0.10.1）：`Part` / `Annotation` / `Selection` 等包装对象直接调；
  - **裸 COM**：`win32com.client` 直接取 `CATIA.Application` 派生接口，绕开 pycatia 包装（`GetMeasurable`、`CreateReferenceFromBRepName`、`UserSurfaces` 走这条路）；
  - **VBA/CATScript**：`SystemService.Evaluate(script, CATVBScriptLanguage, ...)`，把 CATIA 原生 VBScript 作为"官方说法"对照 pycatia 与裸 COM 的结论。
- 规模：**277 条探测记录，188 条 ok / 89 条 fail**。按路径分布：

| 路径 | 记录数 | ok | fail | 说明 |
|---|---|---|---|---|
| pycatia | 113 | 88 | 25 | 缺方法/签名不符会直接抛 `AttributeError`/`TypeError` |
| 裸 COM | 99 | 49 | 50 | 多数失败是 `hr=0x80020009 CATIAMeasurable/方法 X 失败` |
| 裸 COM（raw 接口枚举） | 22 | 8 | 14 | — |
| COM 类型库枚举 | 14 | 14 | 0 | 用类型库确认"有没有这个方法" |
| VBA/CATScript | 29 | 29 | 0 | ok 表示**脚本执行成功**；脚本内部的"方法失败"以返回体里的 `ERR` 行体现（例如 `Limits`） |

### 3.2 关键调用：对象、参数、返回与错误

| 探测点 | 调用对象与参数 | 实测返回 | 错误信息（原样） |
|---|---|---|---|
| 版本 | `SystemConfiguration.Release` | `20` | — |
| 版本/级别/许可 | `SystemService.Environ("CATIA_VERSION"/"CATIA_LEVEL"/"CATLICENSES")` | 全部空串 | — |
| 文档数 | `Documents.Count` | 探测时 19 | — |
| 打开工作副本 | `Documents.Open(path)` | `<PartDocument>` | — |
| **按类型检索（可用）** | `Selection.Search("Type=面,All")` | `Selection.Count = 165` | — |
| **按类型检索（失败）** | `Selection.Search("Type=Face,All")` | 选择集被清空 | `The method Search failed with search string "Type=Face,All"` |
| 边线检索 | `Selection.Search("Type=边线,All")` | `362` | — |
| 选中元素 | `Selection.Item2(i)` | `<SelectedElement>` | — |
| **面引用名** | `SelectedElement.Reference.Name` | `Selection_RSur:(Face:(Brp:(Shaft.1;0:(Brp:(Sketch.1;24)));AtLeastOneNoSharedIncluded:…))`（745 字符） | — |
| 面类型 | `SelectedElement.ValueType` / 元素类型 | `AnyObject` / `PlanarFace`、`CylindricalFace`、`Face` | — |
| **回建引用（三种形式）** | `Part.CreateReferenceFromBRepName(名称, 上下文)`：① `Selection_RSur:(…)` 原样；② bare `(Face:(Brp:…))`；③ pycatia 包装 | 全部失败 | `CATIAPart/方法 CreateReferenceFromBRepName 失败`（`hr=0x80020009`） |
| 测量入口 | `SPAWorkbench.GetMeasurable(引用)` | `<CATIAMeasurable>`（pycatia `SPAWorkbench(...)` 构造签名不符，改用裸 COM） | `TypeError: SPAWorkbench.__init__() takes 2 positional arguments but 3 were given` |
| 面积 | `Measurable.Area` | 平面 `4.1339606492211316e-05`；圆柱 `0.007349158186212324` | — |
| 面积单位 | 换算核对 | **m²**（×1e6 得 41.34 / 7349.16 mm²） | — |
| 周长 | `Measurable.Perimeter` | `49.864` / `222.557` | — |
| 半径 | `Measurable.Radius` | 平面失败；圆柱 `15.769500000000003` | `CATIAMeasurable/方法 Radius 失败`（平面） |
| 长度 | `Measurable.Length` | 圆柱返回 `0.0`（表面长度未定义） | `方法 Length 失败`（平面） |
| 体积 | `Measurable.Volume` | 失败 | `方法 Volume 失败` |
| 中心/轴线/平面/方向 | `GetCenter` / `GetAxis` / `GetPlane` / `GetDirection` | 全部失败 | 四条均为 `方法 X 失败` |
| 几何类型码 | `Measurable.GeometryName` | 平面 `7`；圆柱 `4` | — |
| 用户曲面 | `Part.UserSurfaces` / `.Count` / `.Item(i)` | `Count=29`，`Item` 全部失败 | `CATIAUserSurfaces/方法 Item 失败` |
| 曲面（pycatia） | `Annotation.get_surfaces(o_safe_array)` | pycatia 签名要求传入数组容器（脚本首轮漏参，已记录） | `missing 1 required positional argument` |
| 曲面（VBA，可用） | `Call oAnnot.GetSurfaces(aSu)` | 每标注 1–2 条记录，形如 `A092-0003活塞杆/零件几何体/旋转体.1/面`（**特征级 label，不到具体面**） | — |
| 尺寸上下限（VBA） | `Call oAnnot.DimensionLimit.Limits(b, u)` | 17 条尺寸：`nominalReadable=17`，`limitsReadable=4` | 其余 13 条 `方法 Limits 失败`（写成 `Dim dl: Set dl = oAnnot.DimensionLimit: dl.Limits b, u` 必失败——已实测记录） |
| 尺寸上限（pycatia） | `annotation.dimension_limit().nominal_value` | 17/17 可读（如 `15.0`、`4.2000000000116415`、`54.0`） | — |
| 受控半径 | `Annotation.HasAControledRadius` / `ControledRadius` / `ToleranceZone` / `Dimension3D` | 全部不存在 | `AttributeError: 'Annotation' object has no attribute '…'` |
| PMI 位置 | `Annotation.iX` / `iY` / `iView` | 不存在 | 同上（类型库内部字段，pycatia 未暴露；`Annotation` 也没有 `Position`） |

### 3.3 实测踩到的坑（会误导结论，必须写下来）

1. **检索式必须用本地化类型名**：`Type=面,All` / `Type=边线,All` 可用；`Type=Face,All` / `Type=Edge,All` 一律报错。只测英文会得出"R20 不支持按类型检索"的错误结论。
2. **检索失败会清空选择集**：先搜面再搜边线，若不重新选中就直接枚举，拿到的是边线。脚本里加了 `selection.clear()` + 重新 `search`，并单独记录"边线之后再搜面"的结果（仍是 165）。
3. **`Limits` 只能写成 `Call oAnnot.DimensionLimit.Limits(b, u)`**：先取 `Set dl = oAnnot.DimensionLimit` 再调用必失败。
4. **`ExportData` 不覆盖已存在文件**：导出前必须删旧文件，否则报 `File already exists`。
5. **SPA 单位是 m²**，不是 mm²；直接当 mm² 用会差 6 个数量级。
6. **pycatia 若干包装构造函数与 0.10.1 接口不匹配**（`SPAWorkbench`、`Part`），此时要走裸 COM，不能因此判定"CATIA 不支持"。

---

## 4. 原生几何引用能力矩阵

| 能力 | 接口 | 结果 | 可用性 |
|---|---|---|---|
| 按类型选择面 | `Selection.Search("Type=面,All")` | 165 / 重复两次一致 / 边线之后再选仍 165 | ✅ 可用 |
| 按类型选择边线 | `Selection.Search("Type=边线,All")` | 362 | ✅ 可用 |
| 取选中元素 | `Selection.Item2(i)` | ✅ | ✅ 可用 |
| 取面引用名（签名） | `SelectedElement.Reference.Name` | ✅ 745 字符 BRep 名，含特征链 | ✅ 可用（作签名） |
| 用引用名重建可定位引用 | `Part.CreateReferenceFromBRepName` | 三种形式全失败 | ❌ 不可用 |
| 由面取可测对象 | `SPAWorkbench.GetMeasurable` | ✅（裸 COM） | ✅ 可用 |
| 面积 | `Measurable.Area` | ✅（m²） | ✅ 可用 |
| 周长 | `Measurable.Perimeter` | ✅ | ✅ 可用 |
| 圆柱半径 | `Measurable.Radius` | ✅（15.7695 mm） | ✅ 仅圆柱 |
| 平面周长/圆柱长度 | `Measurable.Length` | 圆柱恒 `0.0` | ⚠️ 不可用于长度 |
| 体积 | `Measurable.Volume` | ❌ | ❌ |
| 面中心 | `Measureable.GetCenter` | ❌ | ❌ |
| 面轴线 / 平面 / 方向 | `GetAxis` / `GetPlane` / `GetDirection` | ❌ | ❌ |
| 几何类型码 | `Measurable.GeometryName` | ✅（7=平面，4=圆柱） | ✅ 可用 |
| 用户曲面枚举 | `UserSurfaces.Item(i)` | ❌（Count=29 但取不到） | ❌ |
| 面的 PMI 关联（到面） | `Annotation.GetSurfaces`（VBA） | ⚠️ 只到**特征级 label** | ⚠️ 半可用 |

> 一句话：**R20 能"认出面"，不能"用名字把面找回来"。** 面级映射只能走「签名比对」，不能走「引用回建」。

---

## 5. PMI 制造语义能力矩阵

40 条标注（1 个标注集，ISO），按类型实测（`semanticInterfaces` 段：逐标注直连 pycatia 真实入口）：

| 语义接口 | 调用 | 尝试 | 读到 | 空 | 说明 |
|---|---|---|---|---|---|
| 粗糙度值 | `Annotation.roughness().field(2)` | 40 | **10** | 30 | 10 条 `FTA_Roughness` 全部读到数值（`1.6`/`0.8`/`0.2`），`applicability=2`、`obtention=1` |
| 公差带 | `Annotation.tolerance_zone()` | 40 | **7** | 33 | 7 条形位公差读到 `form`（如"直平面带定义曲面"）+ `value`（如 `0.2`） |
| 材料条件修饰符 | `Annotation.material_condition()` | 40 | **7** | 33 | `modifier`（如"无修改器"） |
| 简单基准代号 | `Annotation.datum_simple().label` | 40 | **1** | 39 | `A` |
| 基准框内基准 | `Annotation.reference_frame().all_datums_simple` → 裸 COM `Label` | 40 | **1** | 39 | 必须取裸 COM `Label`，pycatia 包装只给 `CATIADatumSimple0` 泛名 |
| 尺寸公称值 | `Annotation.dimension_limit().nominal_value` | 40 | **17** | 23 | 17 条尺寸全部可读 |
| 尺寸上下限 | VBA `DimensionLimit.Limits` | 17 | **4** | 13 | 13 条报"方法 Limits 失败"，只能用公称值 |
| 受控半径 / 尺寸三维 / 单位 / 尺寸类别 | `HasAControledRadius` / `Dimension3D` / `Unit` / `DimensionType` | — | **0** | — | 类型库里根本没有这些入口（R20 + 该标注类型） |
| PMI 位置 / 引线 / 锚点 / 视图 | `iX` / `iY` / `iView` / `Position` | — | **0** | — | 无公开接口 |
| 标注与几何的关联 | `GetSurfaces`（VBA） | 40 | **40** | 0 | 全部有 1–2 条引用，但只是**特征级 label** |

按类型汇总的可用性：

| 标注类型 | 数量 | 可读语义 | 不可读 |
|---|---|---|---|
| `FTA_NonSemanticDimension`（尺寸） | 17 | 公称值、`modifier`、4 条上下限 | 单位、尺寸类型（直径/半径/角度）、其余 13 条上下限 |
| `FTA_Roughness`（粗糙度） | 10 | 数值（1.6/0.8/0.2）、适用性、获得方式 | **参数名（Ra/Rz）与单位没有接口** |
| `FTA_Concentricity/CircularRunOut/Circularity/Straightness`（形位公差） | 7 | 公差带 `form`+`value`、材料条件 `modifier` | 基准体系关联、被测要素到面 |
| `FTA_DatumSimple` / `FTA_ReferenceFrame`（基准） | 3 | 基准字母（`A`） | 基准体系层级、基准与面的绑定 |
| `FTA_Text`（文本） | 3 | 文本内容（经 `text()`） | — |

---

## 6. 实际可用的几何签名字段

结论：**R20 上"面身份"只能靠字符串签名，不能靠引用对象。**

| 签名字段 | 来源 | 稳定性实测 | 建议用途 |
|---|---|---|---|
| `SelectedElement.Reference.Name`（745 字符 BRep 名） | `Selection.Item2(i).Reference.Name` | 同会话两次搜索完全一致；关闭重开后一致（10 个样本） | **主键**：面级映射的比对键 |
| 引用名中的特征链（`Shaft.1`/`Sketch.1`/`Sketch.3`/`Pocket.2`/`Chamfer.4_ResultOUT`/`EdgeFillet.22_ResultOUT`/`CircPattern.2_ResultOUT`） | 由引用名解析 | 同上 | **设计特征↔面关系**的直接证据（第 7 节第 2 条） |
| 面类型（`PlanarFace`/`CylindricalFace`/`Face`、`ValueType=AnyObject`） | 选中元素类型 | 稳定 | 同类校验 |
| `Measurable.GeometryName`（7=平面，4=圆柱） | `GetMeasurable` | 稳定 | 与面类型交叉校验 |
| 面积（mm²，由 m² 换算） | `Measurable.Area` | 稳定 | 辅助签名（容差比对） |
| 周长（mm） | `Measurable.Perimeter` | 稳定 | 辅助签名 |
| 圆柱半径（mm） | `Measurable.Radius` | 稳定（仅圆柱） | 直径/半径类尺寸的几何佐证 |
| 面在检索结果中的序号 | `Selection` 顺序 | 同会话与重开都稳定，但**跨 CATIA 版本/零件版本无保证** | 只作展示，不作业务键 |

**不可用**：面中心、轴线、法向、平面方程、体积 → 无法做"按几何位置/方向匹配"，S3 的映射只能用"签名 + 类型 + 面积/半径 + 特征链"这几项组合。

---

## 7. 九类信息的逐条结论

| # | 任务书要求 | 实测结论 |
|---|---|---|
| 1 | 面的类型、面积、中心、半径、轴线与边界 | 类型 ✅、面积 ✅（m²）、周长 ✅、圆柱半径 ✅；中心/轴线/方向 ❌；边界只能经 VBA `GetSurfaces` 拿到特征级 label |
| 2 | 原生设计特征与最终实体面的关系 | ✅ **可用**：BRep 引用名里直接带特征构造链（如平面 = `Shaft.1`+`Sketch.1`+`Sketch.3`+`Pocket.2`+`Chamfer.4_ResultOUT`+`EdgeFillet.22_ResultOUT`+`CircPattern.2_ResultOUT`）；圆柱面只挂 `Shaft.1`+`Sketch.1` |
| 3 | 尺寸属于直径/半径/长度/角度的判断依据 | ❌ 无原生判据：`Dimension3D`/`DimensionType`/`Unit`/受控半径接口都不存在。只能由「几何佐证（圆柱面→直径/半径）+ 图纸文本 + 人工核对」推断，必须留人工确认 |
| 4 | 尺寸实际单位、上下偏差、绝对极限的字段含义 | 公称值 17/17 可读；上下限 4/17 可读；**单位无字段**（`Unit` 不存在）。因此不能默认 mm，当前实现按"单位未知则不给结构化值"处理 |
| 5 | 形位公差类型、公差带、材料条件修饰符 | ✅ 类型由标注 `Type` 给出（`FTA_Straightness` 等）；公差带 `form`+`value` ✅；材料条件 `modifier` ✅（无 MMC/LMC 字母时可读为"无修改器"） |
| 6 | 基准及基准体系的真实关联 | ⚠️ 半可用：`FTA_DatumSimple.label` 给出 `A`；`FTA_ReferenceFrame` 的基准集合可读；但基准与**具体面**的绑定仍只到特征级，且基准体系层级不开放 |
| 7 | 粗糙度参数名称及单位 | ⚠️ 值可读（1.6/0.8/0.2），**参数名（Ra/Rz）与单位无接口**。按 S1 既定契约：不冒充 Ra，参数名留 `null` |
| 8 | 原生 PMI 的位置、引线、锚点及视图 | ❌ 全部不可读（`iX/iY/iView` 未暴露，`Annotation` 无 `Position`） |
| 9 | 当前 CATIA 支持的 STEP 导出协议及 PMI 保留 | 见第 8 节：只有 AP203（`CONFIG_CONTROL_DESIGN`），PMI 实体全为 0 |

---

## 8. STEP 导出协议与 PMI 保留

```
Document.ExportData(path, "stp")  →  881,634 字节
schema            : CONFIG_CONTROL_DESIGN   （AP203）
ap242Keyword      : false
PMI 实体计数       : ANNOTATION 0 / DRAUGHTING 0 / GEOMETRIC_TOLERANCE 0 /
                    DIMENSIONAL_SIZE 0 / DIMENSIONAL_LOCATION 0 /
                    SURFACE_TEXTURE 0 / GEOMETRIC_TOLERANCE_WITH_DATUM_REFERENCE 0
几何实体计数       : MANIFOLD_SOLID_BREP 1 / SHAPE_REPRESENTATION 3 / ADVANCED_FACE 213
```

- 与实机 E2E 完全一致：OCCT 侧解析到 **213 个面**、`result.pmi.annotations = 0`。
- 结论：**R20 的 STEP 导出不带任何 PMI**。制造语义必须来自原生采集；STEP 只负责几何。这也解释了为什么"STEP 图形 PMI 交叉校验"在 S1 被标为"待 S2 确认后再说"——现在确认了：**没有 STEP PMI 可校验**。
- 未验证项：导出为 AP242 需要 CATIA 端相应配置/许可，本次环境未提供入口，**不做推断**（见第 13 节）。

---

## 9. 实机业务回归（S1 真实链路）

### 9.1 链路与前置

脚本：`frontend/tests/e2e/cad-s2-e2e.mjs`（手动执行，不进 vitest 默认套件）

```
node frontend/tests/e2e/cad-s2-e2e.mjs \
  backend/target/s2-probe/2026-12-07/workcopy-A092-0003.CATPart \
  backend/target/s2-probe/2026-12-07/e2e-report.json
```

报告：`backend/target/s2-probe/2026-12-07/e2e-report.json`；耗时 4 分 10 秒（含 202 个特征逐条确认与一次重解析）。

### 9.2 各步实测值

| 步骤 | 实测 |
|---|---|
| 上传（intake） | `jobId d95d38e0-…`，`inputKind=CATPART`，`PENDING_ANALYSIS` |
| 原生采集 + STEP 导出 + OCCT | `status=SUCCEEDED`、`engineMode=DUAL_SOURCE`、`fusionStatus=NOT_STARTED`、`completion=COMPLETE`、`dataReadiness=NATIVE_AND_GEOMETRY`，`diagnostics=[]` |
| 原生证据 | `available=true`、`sha256=c73e254b…f2cb`、`originalSha256=b6a6e1c6…41b44`、`stepSource=CATIA_EXPORT` |
| 页面视图 | PMI 40 条，`nativeId` 形如 `标注集.1/尺寸.3`；STEP 面 213、STEP PMI 0；证据摘要键 `original/step/result/model/native`；`evidenceUnverified=null` |
| 制造要求 | 45 条（40 条 PMI + 5 条全局），材料 `catia:requirements:material:0` |
| 材料确认 | `1Cr11Ni2W2MoV/GJB2294-1995`，`revision=1` |
| **未核对范围的阻断** | 确认尺寸时未填适用范围 → `CAD_INVALID_REQUIREMENT_REVIEW`：`确认必核制造要求前须核对适用范围。`（符合预期，非静默通过） |
| 尺寸确认（补适用范围） | `catia:标注集.1/尺寸.3`，公称 15，绑定 `S001-F000001`，`revision=2` |
| 加工特征 | 202 条 pending（17 类：fillet / external_cylinder / plane / chamfer / through_hole / hole_candidate / ring_groove / shaft_* / external_cone / freeform_region …），逐条确认后才允许归档 |
| 归档 | `CAD-93C311A6`，`version=1`，`readiness=draft`；`originalSha256`/`stepSha256`/`nativeSha256` 三摘要齐全；`pmiSource=CATIA_COM`、`engineMode=DUAL_SOURCE`、`fusionStatus=NOT_STARTED` |
| **工艺规划输入** | `manufacturingPlanningFacts` 产出 2 条：材料（`1Cr11Ni2W2MoV/GJB2294-1995`）与已确认尺寸（`catia:标注集.1/尺寸.3`，`scope=face`、`faceIds=[S001-F000001]`、`normalizedValue={linear,15,mm}`） |

> `facts` 只有 2 条不是缺陷：其余 43 条要求尚未人工确认，规划输入只收"已确认 + 已绑定 + 值合法"的条目。这正是 S1 设计的行为。

### 9.3 重解析与原生证据保留

```
reparse: jobId e7ee3284-…  status=SUCCEEDED  engineMode=DUAL_SOURCE
         nativeEvidence.available=true  originalSha256 与首轮一致（b6a6e1c6…41b44）
         目录文件：feature-definitions.json / input.step / job.json / model.glb /
                  native/ / native-model.json(254,751 字节) / result.json / source.CATPart
         nativeHashKept=false
```

**`nativeHashKept=false` 的原因已查清**（逐字段比对两份 `native-model.json`，5,422 个叶子节点）：

| 差异来源 | 变化量 | 性质 |
|---|---|---|
| `generatedAt` 时间戳 | 1 处 | 必然变化 |
| `source.path` / `source.workCopy`（作业目录不同） | 2 处 | 必然变化 |
| `designData.sketches[].constraints` 枚举顺序 | 145 处 | **CATIA 侧枚举顺序不稳定**（同一零件两次解析，约束集合相同但顺序置换） |
| **PMI 部分** | **0 处** | 40 条标注、23 semantic / 17 nonSemantic、`annotationsWithGeometryRefs=40`、`geometryRefs=61` 两次完全一致 |

即：**原生语义被完整保留/重建，变的是采集时间戳与草图约束顺序**。同时这次重解析也证明了 2.1 的修复有效——旧证据在被复制前通过了摘要校验，新采集再覆盖，不存在"重算 Hash 洗白"。

> 这条实测给 S3 一个明确要求：**不能用整文件 sha256 当"原生证据未变"的判据**，需要一层"语义摘要"（例如只对 `pmi` + `features` + `manufacturingSemantics` 求稳定哈希）。

---

## 10. 回归测试结果（新旧链路）

### 10.1 前端数据层

```
cd frontend && npx vitest run src/api/cad
Test Files  16 passed (16)
     Tests  99 passed (99)
```

与 S0/S1 报告基线（13 文件 / 80 用例 / 2 失败）相比：**新增 19 个用例，既有 2 个失败用例转为通过，0 删除、0 跳过**。

### 10.2 前端审核界面

```
cd frontend && npx vitest run src/features/cad-analysis
Test Files  7 passed (7)
     Tests  35 passed (35)
```

S0/S1 报告记录的 `StepPmiDetails` 并行负载偶发失败本轮**未复现**：本次是在后端 pytest 同时占满 CPU 的情况下跑的（4m18s，环境耗时 372s），仍然 35/35 通过，包括"零上限偏差 + 面定位不重复 ID""当前 STEP 源的仅审阅字形证据"两条最重的用例。据此把该抖动从"未解决"降级为"未复现"。

### 10.3 后端

```
cd backend/cad-analysis && ../../.venv-cad/Scripts/python.exe -m pytest -q
141 passed, 27 skipped, 54 subtests passed in 354.36s (0:05:54)
```

27 条 skipped 均为既有条件跳过（缺可选依赖/样本），本次没有新增跳过。

### 10.4 静态检查与构建

```
cd frontend && npx eslint src/api/cad src/features/cad-analysis tests   → 0 问题
cd frontend && npx vite build                                          → ✓ built in 53.68s（仅既有 chunk > 500 kB 告警）
```

### 10.5 旧 vs 新链路对照（同一批真实产物）

| 指标 | S1 修复前 | S1+S1.1 现状 |
|---|---|---|
| 页面可见原生标注 | 40 | 40 |
| 审核侧可用要求 | 0 | 45 |
| 归档带原生摘要 | 无 `native` | `assets.native` + `source.nativeSha256` |
| 重解析后原生证据 | 丢失 | 保留（语义完全一致，整文件 hash 因时间戳/顺序变化） |
| 双源状态 | 虚报 `FUSED` | `DUAL_SOURCE + NOT_STARTED` |
| 证据删除/篡改 | 可被跳过 | 一律阻断并给出明确错误码 |
| 序号身份跨作业 | 可能错误继承 | 带作业作用域，不可继承 |

---

## 11. 当前版本真正存在的能力限制（CATIA V5R20）

1. **不能回建面引用**：`CreateReferenceFromBRepName` 对 `Selection_RSur:(Face:(Brp:…))`、bare 形式、pycatia 包装三种全失败 → 只能做签名比对，不能"按引用定位"。
2. **不能读面的位置/姿态**：`GetCenter/GetAxis/GetPlane/GetDirection/Volume` 对 Face 全部失败 → 无法按几何位置匹配、无法算装配关系。
3. **单位与尺寸类别无字段**：`Dimension3D`/`Unit`/`DimensionType`/受控半径接口不存在 → 直径/半径/角度的判定必须靠几何佐证 + 人工核对。
4. **上下限只有 4/17 可读**：其余 13 条 `Limits` 方法失败 → 多数尺寸只能给公称值，不能自动给公差带。
5. **粗糙度参数名不可读**：只有数值与适用性/获得方式，Ra/Rz 无从判断。
6. **PMI 位置/引线/锚点/视图全不可读** → 三维标注联动（S6）在 R20 上没有原生支撑，只能做"列表 ↔ 面"的间接联动。
7. **`UserSurfaces.Item` 不可枚举**（Count=29 但取不到元素）。
8. **STEP 只有 AP203 且不含 PMI** → 无法用 STEP 交叉校验制造语义。
9. **草图约束枚举顺序不稳定** → `native-model.json` 整文件摘要不可作证据判据。
10. **`SystemService.Environ` 取不到版本/许可字符串** → 版本只能靠 `Release` 数值与可执行文件版本推断。

---

## 12. S3 几何映射与制造语义重构的技术依据

1. **面级映射只能"签名匹配"**：
   - 主键 = `SelectedElement.Reference.Name`（745 字符，实测同会话/重开都稳定）；
   - 佐证 = 面类型 + `GeometryName` + 面积（mm²）+ 周长 + 圆柱半径；
   - 特征链（引用名里解析出的 `Shaft.1`/`Pocket.2`/`Chamfer.4_ResultOUT`/`EdgeFillet.*`/`CircPattern.2`）可作为"设计特征 ↔ 面"的桥梁，且是**R20 上唯一可靠的桥**；
   - 因此 S3 的 matcher 需要"多字段加权比对 + 阈值 + 不可靠时明确落 UNRESOLVED"，不能做二元匹配。
2. **PMI → 面的追溯有且只有一条可用路径**：`Annotation.GetSurfaces` 给出**特征级 label**（`零件/几何体/特征/面`），再与引用名里的特征链对齐，最终靠"同一特征下的面候选集"收敛。这个过程必然产生多个候选，**不可直接标 VERIFIED**。
3. **制造语义分层结论**：几何量（面积/半径）可自动化；约束量（公差带、材料条件、基准字母）可读但需人工确认单位/参数名；尺寸类别与公差上下限在 R20 上只能用"公称值 + 人工核对"。
4. **STEP 不参与语义**：融合应定义为"原生语义 + OCCT 几何"的绑定，而不是"两套 PMI 的合并"。S2 已证明 STEP 侧 PMI 为空，原方案里"STEP 图形 PMI 交叉校验"在 R20 环境下应当降级为"仅几何校验"。
5. **状态机需要保持不变**：`engineMode` 仍是双源事实，`fusionStatus` 才代表融合进度（S3 完成后才允许 `PARTIAL`/`COMPLETE`）。实机已验证该拆分不会破坏页面/归档/推理三处消费。

---

## 13. 尚未验证的问题与建议

| # | 问题 | 现状 | 建议 |
|---|---|---|---|
| 1 | AP242 导出与 PMI 保留 | 未验证（本次只确认 AP203 无 PMI） | 需要 CATIA 侧协议/许可入口后再测，**不做推断** |
| 2 | 许可证前置条件 | 已实测阻塞并解决 | 写进部署检查项：会话必须已选定许可证配置；建议服务探活时把"许可证未配置"与"未启动"区分开 |
| 3 | 服务端 `timeoutSec` 不打断进行中的 COM 调用 | 实测任务超 300s 仍 `running`，`cancel` 无效 | 需要"卡死判定 + 会话受控重启"策略（`allow_restart` 已有开关，但只在 `launchedByService` 时生效） |
| 4 | 前端作业期限 360s | 实机正常采集 16–24s，本次卡死才触发 | 保留，但错误信息应区分"超时"与"会话阻塞" |
| 5 | 草图约束顺序不稳定 | 已实测（145 处） | S3 的"原生证据摘要"改为语义摘要，不用整文件 hash |
| 6 | 尺寸上下限 13/17 不可读 | 已实测 | 保持"公称值 + 人工核对"，不要用一般公差自动填补 |
| 7 | 直径/半径/角度判定 | 无原生判据 | 走"几何佐证 + 人工确认"，且必须在 UI 明示依据 |
| 8 | 跨零件同名标注 | `nativeId` 只到"标注集/标注名" | 引入零件/版本身份（S3），或在归档层加零件指纹作用域 |
| 9 | 基准体系层级 | 只能读字母 | 需要另找接口（`ReferenceFrame` 之外的基准体系对象），当前标"半可用" |
| 10 | `UserSurfaces` | Count=29 但不可枚举 | 不依赖该集合做映射 |
| 11 | 五轴/多体零件 | 本次只有一个几何体 | 需要另找多体样本验证（本次不扩样件） |

---

## 14. 回滚方案与声明

回滚（全部在 `frontend/src/**` 与探测脚本，未动数据库、未动已发布算法）：

```
git checkout -- frontend/src/api/cad frontend/src/features/cad-analysis
rm frontend/src/api/cad/cadEvidenceIntegrity.test.js
git checkout -- services/catia-parser/app/s2_probe.py   # 或保留（仅探测脚本，不参与运行时）
```

回滚后行为回到 `d9779a6`：证据校验按"有则校验"、双源仍报 `FUSED`、旧包仍冒充 COM 来源、序号身份可跨作业继承。报告与台账保留（不参与运行）。

**声明**：本次只做了 S1.1 与 S2。未进入 S3，未重构 `matcher.py` 正式算法，未把任何不可靠候选标为 VERIFIED，未修改已发布的加工特征算法，未开发阶段八功能，未合并 `main`、未部署正式环境、未发布新算法、未提交代码。所有实机数字均来自 2026-12-08 本机执行，脚本与产物路径见上文，可复跑复核。

**等待你的阶段验收确认。**
