# CAD 双引擎 V2 重构阶段报告 · S4.0 复审

**复审日期 2026-12-09 · 阶段状态 PARTIAL · S4.1 门禁 BLOCKED**

首轮复审修复代码版本为 `1ba424e`。本轮补闭环的当前口径见 §8。

## 1. 接管基线与环境

- 开工位于 `refactor/cad-dual-engine-v2-s4`，HEAD `b576554`。Git 未报告工作区变更，两个旧 pytest 缓存目录访问受限。未发现仓库 `AGENTS.md`。本地远程跟踪引用最初为 `2480521`。
- 远端 `refactor/cad-dual-engine-v2-s3` 实际为 `af6391eb73f62df4bc610b33f91a8df2c9162dcc`。`2480521..af6391e` 只增加 CAD-EXT-01～06 六份文档。本地 S4 已有 `01d471d` 的修复和 `b576554` 的记录。复审分支 `codex/cad-dual-engine-s4-review` 在 `81e322d` 汇合两边历史。与 `main` 的共同基线为 `53a8f2b`。
- 验证环境为 Windows、PowerShell、仓库 `.venv-cad` 的 Python 3.12.14、Codex 随附 Node v24.22.3、现有 `frontend/node_modules`、Vitest 2.1.9。默认 Python/Node 入口不可用，改用绝对路径。测试使用独立输出目录和 pytest basetemp，未使用业务数据库。

## 2. S0～S3 实际交付与报告差异

| 阶段 | 状态 | 源码与审查结论 |
|---|---|---|
| S0 | VERIFIED | `e666e7f` 总方案、`d9779a6` 报告及台账形成审计清单。不能把预订验收或历史计数当成本次执行结果。 |
| S1 | PARTIAL | `9f1a7ee` 接通 `cadEvidence.js`、`nativeRecognition.js`、`cadRequirements.js`、`localCadAnalysis.js`，供 Node 的 GET、制造要求审核和归档使用。原生数据与 STEP 派生同时保留，角色权限和审核 revision 沿用业务层。新关联产物仍未进入这一层。 |
| S1.1 | PARTIAL | `5465a0a` 增加原生证据删改门禁、状态及身份测试。旧结论称重解析经统一证据入口，实际 retry 仍直接复制原件及复用的 STEP，原件改写可以创建新作业。归档和 release 另有文件验证，现场 Java 同等能力缺少入口证据。 |
| S2 | PARTIAL | `60dc207` 增加 `app/s2_probe.py`、能力报告和 `frontend/tests/e2e/cad-s2-e2e.mjs`。历史自动脚本可验证链路和草稿归档。选首面与批量确认不能验证几何目标正确性。 |
| S3 | PARTIAL | `0835400` 新增原生几何采集、规范注册表、映射、关联、语义和双摘要。语义 builder 由 parser 实际调用，注册表与识别共用 OCCT 面集合。原生 geometry 有独立任务处理器，Node 提交的是 parse。映射、关联、身份审计主要走离线入口，业务未消费其整套结果。 |
| 继承的 S4.0 | PARTIAL | `01d471d` 收紧矛盾证据、拆分、PMI 字段和离线人工门禁，保留原因和候选。旧报告的门禁通过结论覆盖了较窄范围，A02、A07、A08、A10、A11 尚有边界或业务缺口。 |

旧 S3 的 165/213 是单件几何计数，117+48 是算法输出。报告的 16/17 尺寸类型确认包含候选证据，已不能沿用。旧 S4 报告使用既有实机产物重新映射，历史 0/17 确认应标为重算口径。各指标需独立记录几何覆盖、算法一致率与人工真值正确率。

## 3. CAD-EXT-05 A01～A11

| ID | 状态 | 代码位置、根因、修复与剩余门禁 |
|---|---|---|
| A01 | PARTIAL | `geometry_mapping.py:159` 的 `build_candidates`、`contradictions`、`classify` 已将半径、周长、方向及可用形心矛盾列为否决。新增反例复现轴线平行但横向偏移仍 VERIFIED。现在坐标系核验后才检查轴线偏移，VERIFIED 使用同一位置候选集合。缺轴线数据时仍需独立证明。 |
| A02 | PARTIAL | `split_merge_candidates`、`_surface_agree` 已核对部分同面参数、邻接和加权形心。未验证坐标系及多解留待审核。两片上限显式记录，锥面和三片以上能力有限。面积和、邻接、形心仍无法验证所有裁剪边界、无重叠和完整覆盖。 |
| A03 | PARTIAL | `map_geometry`、`_many_to_one_pass`、`_relation_groups`、`audit` 有分组和确认字段门禁。原有记录切片为 8 个面证据、3 个候选和 40 个拆分组合。新增反例后保留完整候选及拆分正反证据，冲突保留待核引用。未验证多体、大规模候选成本和业务消费方。 |
| A04 | PARTIAL | `semantics/builder.py::_dimension_entity` 与 `rules.py::classify_dimension` 对几何推断要求确认级证据，普通候选仅产生假设。历史 16/17 作废。当前 Node 主要从原生字段构造候选，未使用全套跨引擎语义产物。 |
| A05 | PARTIAL | `builder.py::tolerance_read_state`、`rules.py::normalize_tolerance` 区分不可读、未注、表示未知与冲突，保留 0 和 null。现规则不按公称值比例确定表示。基准数组保持顺序，材料条件来自已读字段。复合框、真实偏差表示与 Java 业务序列化覆盖仍不足。 |
| A06 | PARTIAL | `pmi_association.py::_candidate/_verdict/_finalize/confirm` 将候选与确认分开，特征级引用与唯一候选不足以确认目标。离线确认参数可检查授权、作用域、几何、理由、冲突和版本。其授权上下文与 payload 仍由调用方传入，未形成生产 API 强制校验。Node 未接入关联产物，未确认要求仍需在审核列表保留。 |
| A07 | PARTIAL | `extractors/geometry.py::scope_check/edges` 主要使用体收集和名称线索，`GetCenter` 仍写成 midpoint，几何映射未使用该边中点。 `geometry_mapping.py::frame_check` 基于有限样本及中位偏差。同轴样本不足以证明一般 3D 变换、单位和多体归属。 |
| A08 | PARTIAL | `localCadAnalysis.js::evidenceFor` 现从已校验字节解码，retry 使用校验后原件、STEP、识别包及已登记原生证据，读取继承特征的结果时校验结果。离线 `identity.py` 区分文件 SHA256、JSON 摘要和语义摘要。几何、映射、关联、语义文件尚未登记到业务证据清单。重复名作用域和跨版本审核仍缺正式链路校验。旧缺摘要证据可读且原生视图标未校验。 |
| A09 | PARTIAL | `StepPmiDetails.test.js` 重新触发冲突验证，保留阻止保存及确认后结构化载荷断言。A092-0003 及其他样件缺签署真值，单件算法输出不支持制造正确率。 |
| A10 | PARTIAL | `analyze.py` 先在内存构造 registry，`GeometryContext` 从磁盘读已有 hints，然后识别和网格化，最后写 registry。上传入口未在识别前运行融合及生成提示。`main.py` 的 `match/fuse/recognize` 和旧 `unified_package.py` 仍可离线调用，不能接作业务事实生产器。 |
| A11 | PARTIAL | `nativeCatiaClient.js` 向 CATIA 服务传共享盘路径，按任务成功与本地文件存在搬运。缺 job/attempt 与父哈希的跨产物绑定。纯融合模块与 COM 服务有分层，`core/task_manager.py` 在模块级导入 pythoncom。当前 WSL 探测返回 `E_ACCESSDENIED`，Linux 实际导入及生产链未验收。 |

## 4. 调用关系、后续技术顺序

现有 Node 开发调用是 `nativeCatiaClient(parse)` → STEP → `analyze.py` → 本地审核及归档 → 规划快照。Python 规范几何来自同一次读取。S4 待建立的边界是**同一 STEP 快照的几何提取与注册 → 受验证的多源融合 → 原生提示 → 既有特征算法 → 同一制造模型**。加工特征策略沿用已发布版本。

1. S4.1 在用户阶段验收及当前 P0 关闭后建立 provider 接口和可信输入清单，区分同机开发、STEP-only、Windows 终端采集。Linux Java 负责授权、作业/尝试、证据真值与归档。终端进程只在用户已授权的 CATIA 会话中串行处理工作副本，通过内网交付已校验的产物。
2. S4.2～S4.4 把几何、融合和识别拆为同一注册表和拓扑身份上的阶段。在识别前注入受约束 hints。阻断旧配对/旧包生成器绕过确认字段和来源校验。
3. S4.5～S4.6 验证 Java 正式链与 Node 开发链的一致性，覆盖 GET、审核、归档、新版本重解析、规划准入、降级和多样件。待无人值守及签署真值补齐后再评估正式采信。
4. CATIA V5R20 的 AP203/AP214 工件路线不依赖 AP242。eDOCr2 的标注图形辅助识别与 Quiddity 的特征影子校验可各自按设计单独验证。AP242 属于可选派生和验证路线。

## 5. 本次回归记录

复现环境依赖为 pytest 9.2.0、CadQuery 2.8.0、OCP 7.9.3.1.1、pycatia 0.10.1、pywin32 312。以下命令的 `python` 使用根目录 `.venv-cad/Scripts/python.exe`，`node` 使用 Codex 附带 Node 并加入进程 PATH。Python 用例关闭缓存扫描并指定新的独立 basetemp。

| 检查 | 修复前 | 修复后 / 本次状态 |
|---|---|---|
| 原件完整性反例 | 新增单测确认 CATPart 原件改写后 retry 仍创建作业 | CAD API 复测验证拒绝改写源文件，同时保留既有删改、版本、归档及降级断言 |
| 映射反例 | 10 个等价可核候选只返回 3 个。平行但横向偏移 3 mm 的轴线被当作 VERIFIED，两项新增断言先失败 | 候选和逐项证据完整返回，轴线矛盾否决确认 |
| CATIA 服务 pytest | 初跑 100 通过、3 个 setup 错误，旧临时目录权限受限。改 basetemp 后 103 个旧用例通过，新反例单独失败 | `python -m pytest -q -p no:cacheprovider --basetemp=../../backend/target/s40-py-catia-verified --tb=short` 105 项全部通过 |
| OCCT 后端 pytest | 未正确设置 Node PATH 时，128 通过、13 个 JS worker 用例失败、27 跳过、54 子测试通过 | `CAD_FEATURE_TEST_NODE` 指向 Node 绝对路径。定向 `test_feature_engine.py` 为 19 通过、7 跳过。全量 `python -m pytest -q -p no:cacheprovider --basetemp=../target/s40-py-occt-verified -rs --tb=short` 为 **157 通过、2 失败、9 跳过、63 子测试通过**。失败为旧算法退役后占用释放检查（进入待审核）和精确面积查询（worker TIMEOUT）。9 个跳过包含 7 个缺可信 Docker 路径和镜像 ID 的容器测试、2 个缺 NIST 样件的测试 |
| CAD API Vitest | CAD API 与功能联合运行共 133/134，失败为下行的界面用例 | `node node_modules/vitest/vitest.mjs run src/api/cad --maxWorkers=2 --minWorkers=1 --testTimeout=30000`，16 文件 100 项通过。并行重测时个别用例曾超过默认 5 秒，单项校验条件未放宽 |
| CAD 功能 Vitest | StepPmiDetails 的来源冲突提示断言失败，复现历史问题 | 补核对理由和 Ant Design 异步提交等待，保留未勾选拒绝与勾选后合法提交断言。来源冲突定向验证通过。全目录 34 通过、1 失败，60 秒上限下投影原图与 OCR 对照用例超时。该对照用例单独执行在 87.26 秒通过，完整套件仍记录 PARTIAL |
| ESLint | 通过 | `node node_modules/eslint/bin/eslint.js src tests` 退出 0 |
| Vite 生产构建 | 通过 | `node node_modules/vite/bin/vite.js build --outDir ../backend/target/s40-vite-final --emptyOutDir` 退出 0。包含既有大 chunk 提示 |

## 6. A092-0003 与旧格式

- **独立 STEP 验证 VERIFIED**。将旧包的 `viewable.derived.stp` 复制为 `backend/target/s40-step-audit/input.step`，运行 `python backend/cad-analysis/analyze.py backend/target/s40-step-audit A092-0003.stp`，退出 0，输出 result.json、model.glb、geometry-context.json。注册几何 213 面，现有识别算法输出 117 项，STEP 语义 PMI 为 0。
- **旧包导入 VERIFIED**。真实 `A092-0003.catia-recognition` 经 `readRecognitionFolder` 校验 8 个文件及清单，保留 40 条原 PMI，派生 STEP 880193 字节，结构版本 `langworld.catia-recognition/v1`。旧包 PMI 与 STEP 语义分别来自独立证据。
- **CATIA 原生 PMI VERIFIED**。隔离账号的 `GetActiveObject` 返回 `0x800401E3`，启动后打开工作副本阻塞，已中断测试客户端。改从 Windows 用户会话以绝对路径运行 `app.main parse --part <工作副本绝对路径> --out <独立输出目录> --launch`，实际 R20 采集成功，输出 `backend/target/s40-native-audit/user-session-output/native-model.json`。记录 26 个设计形状、318 个参数、40 条 PMI 和 61 个几何引用。17 条尺寸无类型确认，13 条上下限不可读，另外 4 条表示为假设。COM 侧长度单位线索来自零件参数，缺标注直接佐证。
- **CATIA 原生几何 VERIFIED**。在同一 Windows 用户会话经 `app.extractors.geometry --part <同一工作副本> --out <独立 native-geometry.json>` 采集，退出 0，165 面、362 边，165 面有形心、60 面有轴线。已验证采集能力。体归属和一般坐标变换仍需独立验证。
- **CATIA 服务处理器导出 VERIFIED**。默认仅附着模式在单独调用时返回 `0x800401E3`。显式启用启动策略后，同一个 `handle_parse` 使用工作副本成功落盘 `native-model.json` 和 AP203 `input.step`，头部 schema 为 `CONFIG_CONTROL_DESIGN`，并报告 `workCopyClosed=true`、`originalUntouched=true`。产物在 `backend/target/s40-native-audit/service-export-launch`。该验证直接调用处理器，正式 HTTP 编排和 Linux 部署仍未获得实测结果。
- **新导出 STEP 与当前融合复算 VERIFIED**。新导出的 AP203 经同一 `analyze.py` 成功解析，输出 213 个规范面、117 项加工特征和 0 条 STEP 语义 PMI。原件字节 SHA256 匹配 native-model 与 native-geometry 的源字段，导出 STEP 的字节摘要匹配本次 registry。使用新 registry 离线映射及关联后，117 组 VERIFIED、48 组 HIGH_CONFIDENCE。保留全部 40 条 PMI，37 候选、3 未解、0 确认关联。17 条尺寸为假设。八项几何自检通过。产物和复算摘要位于 `backend/target/s40-native-audit/fresh-occt` 与 `fresh-summary.txt`。
- **历史实机产物离线复算 VERIFIED**。实测 CATPart 原件字节 SHA256 与旧 native-model 和旧 native-geometry 的源记录一致，旧 STEP 字节 SHA256 与旧 registry 的记录一致。以当前规则复算 `backend/target/s40-verified-replay`，165 原生面与 213 规范面产生 117 组 VERIFIED 和 48 组 HIGH_CONFIDENCE。40 条 PMI 全部保留，37 候选、3 未解、0 确认关联。17 条尺寸均为假设。文件字节摘要单独计算，八项几何守恒、排他及契约自检通过。此复算采用同一组既有文件，跨引擎文件的业务父链验证仍缺失。
- **采集重跑一致性 VERIFIED**。用本次实机 native-model 和 native-geometry、相同历史 STEP 注册表再运行一次映射、关联和语义，原件与工作副本前后字节摘要一致，最终三份 JSON 的字节 SHA256 与历史输入的当前规则复算逐一相同，3/3。这个对照固定了规则与注册表，检验的是同样件重复采集之后的融合算法一致性。
- **几何覆盖 / 特征算法一致 / 制造正确率**。本次算法覆盖 165/165 原生面及 213/213 规范面，PMI 有候选 37/40。按 feature ID 比较独立旧包 STEP 和新导出 AP203 的两批 result.json，加工特征 ID 集合相同，117/117 条特征 JSON 逐字段相等。缺签署真值，制造正确率和自动绑定准确率均无法统计。

以下为实机新采集与复算产物的文件字节 SHA256。语义规范化摘要不替代这些值。

| 文件 | SHA256 |
|---|---|
| CATPart 原件 | `b6a6e1c63c6cd9549b47f68015a4633d9a5221f8e496273a29f58322ae741b44` |
| 服务处理器导出的 input.step | `1a517fb73959cbc0fef3de6583f4ed7e02463eb398906cb9dd3e361a643abee2` |
| 服务处理器的 native-model.json | `8453ea70e8bed0759ae5055ce070c823ddfe83345bebaf5bb03dafd8aefc8132` |
| 实机 native-geometry.json | `b44f2e9463b37b347d10774ea4c6587c3e6f516dc4d2021c7c65d1fdc7823ba2` |
| 新 STEP 的 geometry-context.json | `b5ee035da44261b5c25e88c519b408063272e0c5c2736a7f296992416fae6d5b` |
| geometry-mappings.json | `3f6550055b23941e371b7fb91d943bf7e7e32ff14051597e6229babc48f02ad6` |
| pmi-associations.json | `1839fc505c53e146919868cdca7df590383417b0b1ed98a0629c0abc4160cd80` |
| semantic-model.json | `ce3095d5d7004ec289864d79147045d77eae4dbb6e14c41cddf03f0930478606` |

## 7. 回滚与阶段门禁

当前 **S4.1 BLOCKED**。未完成的 P0 包括裁剪覆盖与作用域的可验证门禁、融合产物身份和前置调用、绑定证据的正式业务链。现有 Node、Windows/Linux 后续链需分别复核，用户阶段验收仍为必要条件。

需要回滚本次代码增量时，可在复审分支执行 `git revert 1ba424e`，同时将台账更新为回滚状态。已汇入的六份设计文档及原分支提交历史可直接复用。测试产物写到独立 `backend/target/s40-*` 目录，保留供验收复核。

## 8. P0 补闭环复审（2026-12-09）

基线为 `df3af56`，本轮功能代码为 `4e612d7`，后端测试预算调整为 `fa5fbfa`。继续使用 `codex/cad-dual-engine-s4-review`，前文数字保留为上一轮实测。

| 核对项 | 根因与实际变更 | 验证依据 |
|---|---|---|
| A02 拆分覆盖 | `geometry_mapping.py::trim_coverage` 在同一已验证坐标系和裁剪参数图下，核查平面共面或圆柱同轴同半径，核对整个无孔矩形裁剪区的面积，再验证子区无越界、无重叠、无遗漏。圆柱裁剪图要求统一展开接缝，长度限制在一个周期内。缺裁剪证据、复杂裁剪和未知坐标系只保留候选，显式冲突保留诊断且不流入关联候选 ID。自动确认拆分由 `audit` 从原输入重新检查。 | 旧逻辑在两组反例中会写确认 ID，其中一组面积、邻接和形心均符合但覆盖有重叠。补充用例也覆盖越界和有明确裁剪证据的圆柱拆分。 |
| A08 与 A11 采集交接 | `session_manager.py` 在 COM 打开前检查工作副本。 `handlers.py` 在采集后检查源文件及副本，登记本次作业、尝试、原件字节摘要和各产物的父摘要。 `nativeCatiaClient.js` 按本次服务响应及本地原件逐字节校验，复制同一份校验过的字节。 `localCadAnalysis.js` 留存采集清单。 | 可复现旧客户端成功接受字节不匹配的 STEP。接口测试保留原生证据可用且 STEP 导出失败的正常场景。对接需要同版本客户端和 CATIA 服务。 |
| A08 与 A11 融合派生包 | `app.fusion.bundle` 提供显式 build/verify 入口。调用方从可信登记处传 jobId、attemptId、sourceSha256 和已保存的输入清单字节摘要。规定父链为原件→STEP/原生 JSON，STEP→注册表，原生几何+注册表→映射，原生模型+原生几何+映射→关联，原生模型+关联→语义。输出携带父摘要和共同作用域。读取必须另有独立固定的输出清单摘要。 | 夹具覆盖抢用另一作业或尝试、改写原件、登记错误父摘要、错 STEP 注册表、改写派生文件以及重新计算了派生摘要仍混入错误父引用。旧散文件用于诊断仍可读，不能通过严格入口直接登记成受信产物。 |
| A09 既有回归 | 两个后端失败在隔离环境原断言均通过。精确面积查询需要跨 Node 进程执行几何往返，原失败明确为 worker TIMEOUT。退役占用用例原断言只检查待审核，缺执行状态。两条功能测试使用现有可配置的测试用 worker 墙钟预算，并在失败时输出执行状态。前端超时用例在改动前单独运行约 78 秒。减少打开预览后反复做可访问性树名称搜索，使用对话框内的原有标签和按钮文字，显式等待表单提交，保留转角、证据隔离、审核载荷和原图留在窗口内的断言。 | 已发布特征算法、生产 worker 的默认时间和资源上限测试均沿用原契约。详见本节回归结果。 |

严格路径使用 `python -m app.fusion.bundle build --input <目录> --output <新目录> --job-id <作业> --attempt-id <尝试> --source-sha256 <原件摘要> --input-manifest-sha256 <登记摘要>`。读取时改用 `verify` 并传入 `--output-manifest-sha256 <保存的发布摘要>`。两种命令均须从受信登记记录取得参数。并列的旧诊断 CLI 不具备发布权限。

后端故障注入让相同的本地 worker 传输抛出 `TimeoutExpired`，两个场景均产生 `execution=TIMEOUT`、`reviewRequired=true`、空冲突列表。补充执行记录后，并行全量重跑的退役用例在 `elapsedMs=2733.588` 返回 `TIMEOUT`，低于 10 秒的外层预算。 `worker.mjs` 的 QuickJS 中断截止时间来自 `performance.now() + cpuMilliseconds`，内层 200 ms 限时计入主机调度停顿。精确面积场景已在这轮全量通过。两条结果契约测试使用独立的 10 秒外层和 500 ms 内层测试预算，生产默认值及资源限制用例均沿用原契约。

复测使用相同 Windows Python 3.12.14、Node 24.22.3。 `CAD_FEATURE_TEST_NODE` 指向可信 Node 绝对路径。前端用单 worker 运行 CAD API 和 CAD 功能两套测试，用例原有的显式时限保留。验证 `app.fusion.bundle` 可在当前 Python 导入且不加载 COM 模块。该检查属于依赖隔离验证，真实 Linux 端到端由后续业务编排验收。

| 本轮检查 | 最终命令与实测结果 |
|---|---|
| CATIA 服务 pytest | `python -m pytest -q -p no:cacheprovider --basetemp=../../backend/target/s40-close-py-catia-reviewed --tb=short`，114 通过。 |
| OCCT 后端 pytest | `python -m pytest -q -p no:cacheprovider --basetemp=../target/s40-close-py-backend-isolated -rs --tb=short`，**156 通过、3 失败、9 跳过、63 子测试通过**。原退役切换及精确面积两个用例均通过，同配置定向运行也为 2/2。 |
| CAD API 与功能 Vitest | `node node_modules/vitest/vitest.mjs run src/api/cad src/features/cad-analysis --maxWorkers=1 --minWorkers=1 --testTimeout=30000`，23 文件、136 项全部通过。投影对照用例 4.83 秒。 |
| ESLint | `node node_modules/eslint/bin/eslint.js src tests` 退出 0。 |
| 生产构建 | `node node_modules/vite/bin/vite.js build --outDir ../backend/target/s40-close-vite --emptyOutDir` 退出 0。保留原有大 chunk 提示。 |

后端完整套件仍为 **PARTIAL**。三个额外失败为旧特征认领限制检查（未产生期望的冲突记录）、配置排除面（期望 `NO_MATCH`，得到 `TIMEOUT`）和 worker 资源/输出分类（内存与非有限数字的输出均先触发 `TIMEOUT`）。同批三项隔离执行全部通过，耗时分别为 0.42、0.57、1.02 秒。与上一轮同时运行的全量结果（158 通过、1 失败、9 跳过）相比，失败用例随运行条件变化。保留全部原断言和生产沙箱预算。跳过项为未配置可信 Docker 与镜像的 7 个容器用例和缺 2 份 NIST STEP 夹具。日志为 `backend/target/s40-close-backend-isolated.log`。

**A092-0003 实机回归 VERIFIED**。Windows CATIA 的 parse 与 geometry 处理器用同一原件的独立工作副本采集，两个处理器均确认原件未变并返回本次尝试的清单。新 STEP 解析得 213 个规范面、117 项加工特征和 0 条 STEP PMI。经严格 build/verify 的融合输出保留 117 组 VERIFIED 一对一和 48 组 CANDIDATE 拆分。117/165 原生面、117/213 规范面有确认映射，165/165 原生面仍有映射可能。全部 40 条 PMI 保留，37 条有候选、3 条未解、0 条确认，17 条尺寸类别仍为假设。旧识别包仍可导入 8 个配套文件和 40 条 PMI。实机文件及日志位于 `backend/target/s40-close-real`。

**门禁边界**。CATIA R20 当前产物缺少可独立确认整个裁剪环的字段。实际拆分保留为可追溯的待核候选。旧 PMI 关联模块的具体特征候选仍需独立目标证据及业务确认门禁。以受信登记摘要验证融合清单仅证明来源和依赖一致。几何处理器这轮经 Python 直调验证，现行 HTTP 作业模型没有公开该任务类型。异构调度和 Linux 生产调用继续等待 S4.1 用户验收。

回滚本轮代码可执行 `git revert 4e612d7`，开发客户端与 CATIA 服务需要一起回退。已采集产物及旧审核记录保持原样。本轮融合收据仅由支持该版本的校验器读取。

## 9. OCCT 全量回归补验（2026-12-09）

从 `e8d3d72` 继续定位 §8 全量复测的 3 个失败。共用根因位于 `backend/cad-analysis/recognition-worker/worker.mjs` 的 QuickJS 中断处理，原实现将 `cpuMilliseconds` 加到 `performance.now()`。工作进程暂停调度也会消耗这段时间，导致 guest 提前返回 `TIMEOUT`。

| 失败场景 | 真实失败路径及回归断言 |
|---|---|
| 旧特征认领限制 | worker 中断后提前退出，未达到 `feature_engine.py` 的旧特征冲突判定。复测保留 `reviewRequired`、占用面拒绝及冲突 ID 为 `F099` 的断言。 |
| 参数配置排除面 | 无匹配的正常算法被中断。保留配置排除后执行状态为 `NO_MATCH` 的断言。 |
| 内存与输出分类 | 资源分配或结果校验前被中断。保留栈/内存 `RESOURCE_LIMIT` 与非有限数/超出契约字段 `INVALID_OUTPUT` 的断言。 |

新增回归仅推进 Node 宿主的经过时间，仍由真实 QuickJS 运行原场景的算法源码。修复前稳定得到 4 个 `TIMEOUT`，包含旧要素认领、无匹配、内存限制和非有限数。修复后相关 7 项定向测试通过，包含原有无限循环超时检查。

QuickJS 现在按 `process.cpuUsage` 的用户态及内核态差值执行 guest CPU 预算。Python 传输仍独立执行墙钟超时，原 QuickJS 内存、栈限制和输出校验仍生效。恢复前一轮两个用例临时使用的较大测试时间预算，采用与其他用例相同的默认 worker。已发布算法文件和配置未改动。

第一次全量复测为 **159 通过、1 失败、9 跳过、63 子测试通过**。原三项全部通过，另一个组合特征版本用例因特征列表为空而失败。当时该用例没有输出执行状态。追加执行状态作为失败诊断，保留原有版本和子特征断言。随后在同一配置下定向跟踪该用例 10 次，20 次 worker 调用均返回 `OK`。该定向结果不计入全量通过。首轮日志位于 `backend/target/s40-worker-cpu-full.log`。

**最终全量 VERIFIED**。在正常 Windows 用户会话使用同一 Python 3.12.14、pytest 9.2.0、Node 24.22.3，保持目录及默认测试选择不变。执行 `python -u -m pytest -v -p no:cacheprovider --basetemp=../target/s40-worker-cpu-acceptance -rs --tb=short`，其中 `CAD_FEATURE_TEST_NODE` 指向 Node 绝对路径。收集 169 项，**160 通过、0 失败、9 跳过、63 子测试通过**，用时 501.45 秒，退出码 0。原三项、组合特征版本用例、新回归及无限循环超时用例均在此完整运行中通过。日志位于 `backend/target/s40-worker-cpu-acceptance.log`。

9 项跳过沿用仓库已有条件。7 项缺可信 Docker 路径及固定镜像 ID，另 2 项缺 NIST AP203 和 AP242-e1 STEP 夹具。固定 Docker 镜像需单独构建和验证后才能携带此次 worker 修复。S4.1 继续等待用户阶段验收。

## 10. 补验 OCCT 全量中的九项跳过（2026-12-09）

在 `codex/cad-dual-engine-s4-review` 的 `4ef88aa` 上补齐测试输入。以下验收覆盖对应 §9 的 9 项跳过。

| 原跳过用例 | 对 S4.0 验收的影响 |
|---|---|
| `test_configured_kernel_boundary_and_exact_geometry` | 校验容器 UID、网络、只读文件系统、能力、资源配额及精确几何回调，属于容器隔离门禁。 |
| `test_parent_deadline_removes_container` | 校验父进程墙钟超时清理。QuickJS guest 改用 CPU 计时后，仍需验证外层超时生效。 |
| `test_one_container_serves_every_algorithm_of_a_plan` | 校验生产容器会话的一计划一容器及逐算法执行。 |
| `test_guest_timeout_keeps_the_container_for_the_next_algorithm` | 校验 guest 超时后，同一容器可以继续执行后续算法。 |
| `test_a_different_snapshot_is_never_answered_from_the_cached_geometry` | 校验几何快照身份改变时不复用旧几何。 |
| `test_session_cleanup_removes_its_container` | 校验容器会话结束后清理。 |
| `test_guest_limits_allow_independent_algorithm_to_finish` | 校验容器内 guest 超时、内存限制与后续独立算法的状态分类，直接覆盖 §9 对 worker 的改动。 |
| `test_nist_graphic_only_never_invents_dimension_values` | 校验 AP203 图形 PMI 不冒充尺寸制造事实。补充 S4.0 的旧协议回归覆盖。 |
| `test_nist_semantics_and_exact_face_references` | 校验 AP242-e1 已有语义、实体面引用、单位、公差及基准组的读取。V5R20 的生产解析仍以现有导出协议为准。 |

### NIST 夹具与字节校验

从美国国家标准与技术研究院（NIST）的 MBE PMI Validation and Conformance Testing 项目获取官方归档，仅提取两份测试指定的 CTC 01 ASME1 STEP 文件。归档 SHA-256 为 `8fa78429e6d8d9b0d7681d223b6aa9ec98c3772185c55b1a0e3679b21c181911`。仓库用限定范围的 Git 属性保留这两份夹具的原始行尾和文件字节。[NIST 项目下载页](https://www.nist.gov/ctl/smart-connected-systems-division/smart-connected-manufacturing-systems-group/mbe-pmi-0) · [官方 ZIP](https://www.nist.gov/system/files/documents/noindex/2024/06/19/NIST-PMI-STEP-Files.zip)

| 归档中的文件 | 字节数 | SHA-256 |
|---|---:|---|
| `AP203 with PMI/nist_ctc_01_asme1_ap203.stp` | 1190836 | `a3058f47323c7e0e24249eeaa19939867e66b243058805f67cd1b93c41f6c806` |
| `nist_ctc_01_asme1_ap242-e1.stp` | 396445 | `85a5752da05f53c456ca3a9e038c90358e1d5a3141d1f0d6e5f0970f2356e821` |

从 `backend/cad-analysis` 执行 `python -m pytest -v -p no:cacheprovider --basetemp=../target/s40-nine-nist test_step_pmi.py -k nist -rs --tb=short`。两项原断言均通过，耗时 116.59 秒。

### Docker 测试配置

本机 Docker Desktop Linux 引擎启动后响应正常，服务端版本为 29.7.2。以缓存的 `node:24.3.0-alpine` 为基础，从当前 checkout 的 `backend/cad-analysis/recognition-worker/Dockerfile` 构建本地测试镜像 `cad-recognition-worker:s40-4ef88aa`。使用镜像 ID `sha256:baf6241a94b000acd1a935ae7fb889abbbff40422677e4b50dcc8beecd3a9f06`，运行受限的 `sha256sum` 检查镜像中的 `worker.mjs` 与 checkout 字节一致，SHA-256 为 `73296d7f240eddbb0908f54f04883192f2bb0226b56bcc0469644b23a37fa5ce`。

通过进程级 `CAD_FEATURE_TEST_DOCKER` 指定本机 Docker 可执行文件的绝对路径，`CAD_FEATURE_TEST_IMAGE` 指定上述镜像 ID。继续通过 `CAD_FEATURE_TEST_NODE` 指定 Node 24.22.3 的绝对路径。测试镜像与设置仅用于本机复测，生产运行时登记未变。

### 全量复测与门禁

在正常 Windows 用户会话中从 `backend/cad-analysis` 执行 `python -u -m pytest -v -p no:cacheprovider --basetemp=../target/s40-nine-full -rs --tb=short`，使用 Python 3.12.14、pytest 9.2.0 及上述三个环境变量。未指定测试筛选。日志位于 `backend/target/s40-nine-full.log`。

| OCCT 完整后端 | 通过 | 失败 | 跳过 | 通过的子测试 |
|---|---:|---:|---:|---:|
| §9 补配置前 | 160 | 0 | 9 | 63 |
| 本轮补齐后 | 169 | 0 | 0 | 63 |

**全量回归 VERIFIED**。本轮收集 169 项，耗时 1015.44 秒，退出码 0。七项 Docker 和两项 NIST 均在这一次全量运行中通过。测试断言和已发布算法沿用原版本。

本轮消除了这九项对 S4.0 后端验收的阻塞。容器隔离证据来自本机 Docker Desktop 的 Linux 引擎，正式 Linux 服务的部署编排、权限配置和跨作业资源管理仍待现场验证。A092-0003 CATIA 实机证据沿用 §8，本轮 OCCT 全量中的 A092 图形 PMI 回归通过。S4.1 仍为 **BLOCKED**，等待用户阶段验收。

本轮仓库增量仅包括两份 NIST 夹具、对应的 Git 属性和验收文档。回滚时可在复审分支反向提交本轮增量。本机测试环境变量随该进程结束失效，测试镜像按独立标签保留供复跑。
