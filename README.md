# 智能工艺系统 · DEV-01

本次仅交付工程底座。工艺任务和管理导航是占位，不包含业务 CRUD。演示身份、写入、AI 均为模拟，接口仅在 `dev` 或 `test` profile 注册；默认 profile 不信任开发身份，不能作为厂内认证方案。正式部署前须接入厂内身份与访问控制，禁止启用开发 profile。API 契约为 `backend/src/main/resources/openapi.yaml`，运行后可访问 `/api/v1/openapi.yaml`。

## 数据库与后端

目标基线为 JDK 17、Spring Boot 3.3.13、MySQL 8.0；实际验证版本以交付记录为准。准备独立 MySQL 数据库 `smart_process` 与测试库 `smart_process_test`，分别创建受限账号并授予相应库权限。也可用 Docker：`docker run --name smart-process-mysql -e MYSQL_ROOT_PASSWORD=<密码> -p 3306:3306 -d mysql:8.0`，随后连接 MySQL 创建两个库及账号。不要将真实密码提交到项目。

在 PowerShell 中设置 `$env:DB_URL='jdbc:mysql://localhost:3306/smart_process?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC'`、`$env:DB_USER='...'`、`$env:DB_PASSWORD='...'`；进入 `backend/`，运行 `./mvnw.cmd spring-boot:run "-Dspring-boot.run.profiles=dev"`。Flyway 启动时自动执行 `src/main/resources/db/migration/`；使用仅属于本项目的空库。Linux 使用 `./mvnw spring-boot:run -Dspring-boot.run.profiles=dev`。

已安装 Maven 时可设置 `MAVEN_HOME` 指向 Maven 目录，两个启动脚本会优先使用其中的 `bin/mvn`；本次验证使用 Maven 3.9.9。Windows 例如 `$env:MAVEN_HOME='D:/tools/apache-maven-3.9.9'`，并可在命令中加 `'-Dmaven.repo.local=D:/可写目录/maven-repository'` 指定依赖缓存。未设置时脚本尝试下载 Maven 到用户目录；本机 PowerShell 首次自动下载遇到 TLS 连接失败，应使用已校验的本地 Maven 或修复网络后再试。无须修改 `USERPROFILE`。

测试：先将 `DB_URL` 指向独立测试库，设置 `$env:MYSQL_INTEGRATION='true'`，运行 `./mvnw.cmd verify`。该集成测试会向测试库写一条演示记录；未设置变量时仅运行不需要数据库的单元测试。不要将测试指向生产库。

## 前端

进入 `frontend/`，使用 Node 20 和 npm 运行 `npm ci`，再运行 `npm run dev`；`/api/v1` 默认代理到 `http://localhost:8080`，可按 `.env.example` 创建 `.env.local` 改变目标。后端不可达时页面显示错误，不自动切换模拟数据。`frontend/index.html` 是 Vite 源入口，`frontend/dist/index.html` 是构建产物，不能作为独立静态演示页直接打开。

离线页面演示位于根目录 `demo/`：直接在浏览器打开 `demo/智能工艺系统页面原型.html` 查看页面交互；打开 `demo/DEV-01权限与错误演示.html` 体验角色授权、403、模拟 AI 和连接失败提示。两页使用内置数据，不需要 npm、Vite、后端、数据库或网络请求；刷新会重置数据。

按页面拆分的独立演示位于 `demo/pages/`（12 个页面 + 索引页，`index.html`），样式与数据结构按《智能工艺系统页面设计与UI规范》和开发文档的接口契约编写。数据来自 `demo/data/*.json`，页面通过 `fetch` 读取；浏览器在 `file://` 下禁止该操作，请双击 `demo/pages/本地预览.cmd` 或在项目根目录执行 `python -m http.server 8123`，再访问 `http://localhost:8123/demo/pages/index.html`。数据字段与后端映射见 `demo/data/README.md`。

检查命令：`npm run lint`、`npm test`、`npm run test:e2e`（首次运行需 `npx playwright install chromium`，或设置 `PLAYWRIGHT_CHROME_PATH` 为本机 Chrome 可执行文件）、`npm run build`。浏览器测试占用 5173、5175 端口，以测试专用 HTTP 服务和请求拦截验证代理及错误，并在结束时关闭服务。操作权限尚无完整页面读取契约，目前路由将任务映射至 `task.read`，工作流映射至 `workflow.edit`，审核映射至 `knowledge.review`，规则和资源分别映射至 `rule.write`、`resource.write`；其他页面暂以各自的读取权限键保守关闭。后续须按厂内实际授权契约调整，页面守卫不能代替服务端授权。

访问 `/` 时优先进入任务入口；没有任务读取权时，按路由配置顺序进入第一个获授权的可见入口，无任何可见入口时显示授权提示。直接访问无权页面显示拒绝，未知路径显示页面不存在。桌面侧栏可折叠并记住偏好，窄屏通过抽屉打开导航。

本机验证记录（2026-11-30）：Node 20.18.0、npm 10.8.2、Amazon Corretto 17.0.12、Maven 3.9.9、Spring Boot 3.3.13 和 MySQL Community 8.0.44。`npm ci`、lint、5 项单元测试、5 项 Playwright 用例和构建通过；构建有主包超过 500 KB 的提示。使用独立 MySQL 测试库启用 `MYSQL_INTEGRATION=true`，`mvnw.cmd verify` 的 5 项测试通过，Flyway 将空库迁移到 V1。另以 dev profile 和独立开发库启动后端，通过默认 Vite 代理确认工艺员写入返回 403、计数不变，维护人员写入成功且计数增加。Playwright 的请求替身测试与这次真实数据库联调分别进行。Windows 和 Unix 的 `mvnw` 为项目内轻量下载启动脚本，不包含官方 Wrapper JAR；本机使用 `MAVEN_HOME` 指向已校验的 Maven 分发包执行。

## 手动验收

1. 直接打开 `demo/` 的两个离线页面验收交互。真实联调时以 dev profile 启动后端并使用 `npm run dev`。选择开发联调账号，查看接口返回的授权；直接访问 `/knowledge-reviews`，分别以两种角色核对拒绝和允许，刷新后仍应保持角色。
2. 工艺员直接请求 `POST /api/v1/demo/writes`，头 `X-Demo-Role: planner`，JSON `{"note":"演示"}`；应收到 403。前后分别以同一头请求 `GET /api/v1/demo/writes/count`，确认数量不变。改为 `maintainer` 再发送，应成功且数量增加。
3. 在离线权限演示页输入 `FAIL` 验证模拟 AI 失败，空输入验证字段错误；真实联调时断开后端验证连接错误提示。演示数据不是工艺依据。

## 待联调与可逆选择

厂内环境与身份来源、AI API、现有工艺系统回执、解析样件及工艺卡、规则和资源台账均待提供；真实业务字段不能由演示推定。当前选用请求头模拟身份、隔离的演示写表和固定 AI 响应；这些都是开发用途的可替换选择。业务状态、正式业务接口和权限细节按开发文档后续任务实现。
