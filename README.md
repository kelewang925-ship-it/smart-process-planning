# 智能工艺系统

`frontend/` 当前注册 16 个业务路由，其中 13 个配置了侧边栏入口。「工艺编制工作台」入口会打开可访问的任务，工作流编排和智能体配置从各自的上级页面进入。Java 后端提供 DEV-01 的工程底座和模拟身份、演示写入及 AI 接口，演示接口仅在 `dev`、`test` profile 注册。后端现有接口契约为 `backend/src/main/resources/openapi.yaml`，运行后可访问 `/api/v1/openapi.yaml`。

## 本地运行快速开始（Windows）

**独立开发工艺推理**　使用 Node.js 20.18 或以上版本，在 `frontend/` 执行 `npm ci`，设置 `VITE_DATA_SOURCE=local` 后执行 `npm run dev`。在「智能工艺任务 → 创建任务 → 标准样本」选择活塞杆，核对条件后进入工作台试运行。此路径无需安装 CAD 环境或启动代理，仅用于开发验证。详见 [P0 阶段报告](docs/technical/P0-标准制造数据完善及推理接入阶段报告.md) 和 [输入规范](docs/technical/工艺推理输入数据结构与开发规范.md)。

本地样例模式由前端 Vite 服务提供页面和本地业务接口，不需要启动 Java 或 MySQL。三维解析需要 Python 环境；连接真实智能体还需要单独启动 33000 代理并配置令牌。以下命令在 PowerShell 中执行，除特别说明外，路径均相对于本项目根目录。

### 1. 准备三维解析环境

安装 Python 3.12 和 Node.js 20。首次运行时，在项目根目录创建 Python 环境并安装 CAD 依赖：

```powershell
py -3.12 -m venv .venv-cad
.\.venv-cad\Scripts\python.exe -m pip install -r backend/cad-analysis/requirements.txt
```

Python 解析程序由前端服务在提交解析作业时启动，无须另开常驻 Python 服务。STEP/STP 可直接解析；CATPart 还需要已授权的 CATIA 会话或独立转换器，见[三维模型解析配置](docs/technical/CAD-standalone-analysis.md)。

### 2. 配置并启动前端

首次运行时复制配置模板；如果 `.env.local` 已存在，请直接编辑，不要覆盖已有配置：

```powershell
cd frontend
Copy-Item .env.example .env.local
npm ci
```

在 `frontend/.env.local` 中设置本地模式和 Python 路径，例如（路径按实际项目位置修改）：

```dotenv
VITE_DATA_SOURCE=local
CAD_ANALYSIS_PYTHON=D:/projectCode/smart-process-planning/.venv-cad/Scripts/python.exe
CAD_ANALYSIS_CATIA_ENABLED=false
```

在 `frontend/` 目录启动，并保持终端运行：

```powershell
npm run dev
```

访问 [http://127.0.0.1:5173/](http://127.0.0.1:5173/)；三维解析入口为「工艺编制 → 三维模型解析」。本地数据会写入 `frontend/src/api/data/`，解析作业保存在 `backend/target/cad-analysis/`。

### 3. 启动 33000 智能体代理（需要智能体时）

智能体平台的参考前端是独立项目，不在本仓库内。本机示例路径为 `D:/projectCode/starlinks-ai-app-ui`；其他环境请使用实际安装路径，并确保其 Vite 配置将 `/api/agent` 转发至可用的智能体平台。在另一个 PowerShell 终端启动：

```powershell
cd D:/projectCode/starlinks-ai-app-ui
npm run dev -- --host 127.0.0.1
```

该参考项目使用 33000 端口；本机可通过 [http://127.0.0.1:33000/ui/ai-app](http://127.0.0.1:33000/ui/ai-app) 检查服务。然后在本项目的 `frontend/.env.local` 配置：

```dotenv
AGENT_DEV_BASE_URL=http://127.0.0.1:33000
AGENT_DEV_PROXY_TARGET=http://ai-hub.xianxtw.cn
AGENT_DEV_TOKEN=填写实际平台令牌
```

`AGENT_DEV_PROXY_TARGET` 应与「系统管理 → 接口连接」中填写的平台基础地址一致，示例地址仅适用于对应的本机代理配置。令牌从平台获取并仅保存在本地配置中，不要提交或发给他人。智能体配置还需绑定可用的平台连接和 `definitionId`；未绑定的工作流可按需设置 `AGENT_DEV_DEFINITION_ID`。配置变化后确认 Vite 已重启，必要时手动重启。详见[智能体使用文档](docs/智能工艺系统智能体使用文档.md)。

### 4. Java 后端（可选）

只有联调 Java 接口时才需启动 JDK 17、MySQL 8 和后端，并将前端切换到 `VITE_DATA_SOURCE=api`。数据库、账号和启动命令见下方「数据库与后端」。当前 Java 演示底座尚未实现全部本地业务及 CAD 接口，切换后应以实际后端能力为准。

## 数据库与后端

目标基线为 JDK 17、Spring Boot 3.3.13、MySQL 8.0；实际验证版本以交付记录为准。准备独立 MySQL 数据库 `smart_process` 与测试库 `smart_process_test`，分别创建受限账号并授予相应库权限。也可用 Docker：`docker run --name smart-process-mysql -e MYSQL_ROOT_PASSWORD=<密码> -p 3306:3306 -d mysql:8.0`，随后连接 MySQL 创建两个库及账号。不要将真实密码提交到项目。

在 PowerShell 中设置 `$env:DB_URL='jdbc:mysql://localhost:3306/smart_process?useUnicode=true&characterEncoding=utf8&serverTimezone=UTC'`、`$env:DB_USER='...'`、`$env:DB_PASSWORD='...'`；进入 `backend/`，运行 `./mvnw.cmd spring-boot:run "-Dspring-boot.run.profiles=dev"`。Flyway 启动时自动执行 `src/main/resources/db/migration/`；使用仅属于本项目的空库。Linux 使用 `./mvnw spring-boot:run -Dspring-boot.run.profiles=dev`。

已安装 Maven 时可设置 `MAVEN_HOME` 指向 Maven 目录，两个启动脚本会优先使用其中的 `bin/mvn`；本次验证使用 Maven 3.9.9。Windows 例如 `$env:MAVEN_HOME='D:/tools/apache-maven-3.9.9'`，并可在命令中加 `'-Dmaven.repo.local=D:/可写目录/maven-repository'` 指定依赖缓存。未设置时脚本尝试下载 Maven 到用户目录；本机 PowerShell 首次自动下载遇到 TLS 连接失败，应使用已校验的本地 Maven 或修复网络后再试。无须修改 `USERPROFILE`。

测试：先将 `DB_URL` 指向独立测试库，设置 `$env:MYSQL_INTEGRATION='true'`，运行 `./mvnw.cmd verify`。该集成测试会向测试库写一条演示记录；未设置变量时仅运行不需要数据库的单元测试。不要将测试指向生产库。

## 前端

进入 `frontend/`，使用 Node 20 和 npm 运行 `npm ci`，再运行 `npm run dev`，默认访问 `http://127.0.0.1:5173/`。浏览器通过统一的 `/api/v1` 请求访问 Vite 本地接口。`frontend/src/api/endpoints.js` 集中定义请求路径和方法，`business.js` 负责传输，请求处理和数据读写也在 `frontend/src/api/`。业务页面使用同一请求入口，不直接导入 JSON。

开发服务读取 `frontend/src/api/data/*.json`。例如新建任务调用 `POST /files` 和 `POST /tasks`，服务将任务、详情和文件元数据写回相应的 JSON，刷新或重启服务后仍可读取。JSON 样表来自 `demo/data/`，正式前端运行以 `frontend/src/api/data/` 为准。工艺推理、文件解析、工具调用和外部回执仍使用模拟结果。`npm run build` 后可在相同模式用 `npx vite preview` 预览。

开发后端接口时，按 `.env.example` 设置 `VITE_DATA_SOURCE=api` 与 `VITE_API_TARGET`，页面请求会由 Vite 转发到后端。优先在 `src/api/` 处理请求和返回差异。后端不可达时页面显示错误。厂内部署需要实际业务接口和身份系统。

### 工作台 CAD 三维预览

本地业务模式下，从「工艺编制工作台」打开任务，点击顶部「CAD 三维预览」。有操作权限且处于「文件解析与特征分析」节点时，可以选择 `piston_rod_samples/P02_radial_holes/model.step` 并上传。后续节点可通过同一入口查看已有模型。服务端用 OCCT 生成 GLB，工作台可旋转、平移、缩放并拾取 CAD 面。原始文件与预览结果生成在 `backend/target/cad-preview/`，由任务接口授权访问。

CATPart 转换使用 Windows CATIA V5 的 COM 会话。准备已获授权的专用 Windows 用户和 CATIA 会话，确认该会话可以导出 STEP，在同一 Windows 用户会话启动前端服务前配置 `CAD_CATIA_ENABLED=true`。启动后工作台开放 `.CATPart` 上传。预览适配器打开上传的零件，导出 STEP，并关闭该文档。请先用测试零件验证部署环境的 CATIA 版本和导出许可。配置和能力范围见 [CATIA 解析模块技术设计](docs/technical/CAD-CATIA-technical-design-v0.1.md)。

无 CATIA 的环境可使用经授权的独立转换程序。设置 `CAD_CATPART_CONVERTER` 为可直接执行的程序的绝对路径。适配程序按顺序接收输入 CATPart 和输出 STEP 的绝对路径，完成后返回退出码 0。该配置优先于 Windows Automation。供应商工具参数由适配程序转换为其自身命令格式。

采用 `VITE_DATA_SOURCE=api` 部署时，目标 Java 服务须实现技术设计中的任务授权与预览接口。当前仓库中的 Spring Boot 演示底座仍需接入这些业务接口。

### 独立三维模型解析

通过「工艺编制 → 三维模型解析」进入独立的上传和审核页面。Python / Open CASCADE 需要单独配置，CATPart 由服务端 PyCATIA 或独立转换器先转为 STEP。 [运行配置与 Demo 对照](docs/technical/CAD-standalone-analysis.md)

离线页面演示位于根目录 `demo/`：直接在浏览器打开 `demo/智能工艺系统页面原型.html` 查看页面交互；打开 `demo/DEV-01权限与错误演示.html` 体验角色授权、403、模拟 AI 和连接失败提示。两页使用内置数据，不需要 npm、Vite、后端、数据库或网络请求；刷新会重置数据。

从 [Demo 页面索引](demo/pages/index.html) 可查看 14 个独立页面的演示。知识库、规则库和资源台账的三栏设计以 `demo/pages/` 为准，智能体配置演示位于 `demo/codex/`。两套原型各自读取目录对应的 JSON 样表，路由与文件的对照见 [Demo 对照表](demo/codex/README.md)。双击 `demo/pages/本地预览.cmd`，或在项目根目录执行 `python -m http.server 8123` 后访问 `http://localhost:8123/demo/pages/index.html`。

本地业务服务的三库分类、原记录映射及资源匹配接口见 [三库 V1.2 兼容映射与预检](docs/technical/三库_V1.2_兼容映射与预检.md)。

在本地样例模式下，维护人员可在「系统管理 → 用户与权限」创建角色并用权限树授权、创建用户、分配角色和启停账号。开发联调账号选择器只显示启用账号。开启外部 API 模式时，页面以厂内身份服务返回的授权为准，账号状态通过 `PATCH /api/v1/admin/users/:id/status` 更新，具体校验由厂内服务实现。基础数据支持 CSV 模板与 CSV、JSON 导入预检。

检查命令：`npm run lint`、`npm test`、`npm run test:e2e`（首次运行需 `npx playwright install chromium`，或设置 `PLAYWRIGHT_CHROME_PATH` 为本机 Chrome 可执行文件）、`npm run build`。浏览器测试用独立端口验证 API 代理、授权与错误状态，并在结束时关闭测试服务。页面读取和操作权限按接口返回的授权项判断，厂内接入时按实际权限契约复核。

访问 `/` 时优先进入任务入口；没有任务读取权时，按路由配置顺序进入第一个获授权的可见入口，无任何可见入口时显示授权提示。直接访问无权页面显示拒绝，未知路径显示页面不存在。桌面侧栏可折叠并记住偏好，窄屏通过抽屉打开导航。

本机验证记录（2026-11-30）：Node 20.18.0、npm 10.8.2、Amazon Corretto 17.0.12、Maven 3.9.9、Spring Boot 3.3.13 和 MySQL Community 8.0.44。`npm ci`、lint、5 项单元测试、5 项 Playwright 用例和构建通过；构建有主包超过 500 KB 的提示。使用独立 MySQL 测试库启用 `MYSQL_INTEGRATION=true`，`mvnw.cmd verify` 的 5 项测试通过，Flyway 将空库迁移到 V1。另以 dev profile 和独立开发库启动后端，通过默认 Vite 代理确认工艺员写入返回 403、计数不变，维护人员写入成功且计数增加。Playwright 的请求替身测试与这次真实数据库联调分别进行。Windows 和 Unix 的 `mvnw` 为项目内轻量下载启动脚本，不包含官方 Wrapper JAR；本机使用 `MAVEN_HOME` 指向已校验的 Maven 分发包执行。

## 手动验收

1. 运行 `npm run dev` 后访问任务页面，新建任务并检查 `frontend/src/api/data/tasks.json`。联调 DEV-01 后端时以 dev profile 启动后端，并以 `VITE_DATA_SOURCE=api` 启动前端。切换开发联调账号后分别访问 `/knowledge-reviews`，核对拒绝与允许。
2. 工艺员直接请求 `POST /api/v1/demo/writes`，头 `X-Demo-Role: planner`，JSON `{"note":"演示"}`；应收到 403。前后分别以同一头请求 `GET /api/v1/demo/writes/count`，确认数量不变。改为 `maintainer` 再发送，应成功且数量增加。
3. 在离线权限演示页输入 `FAIL` 验证模拟 AI 失败，空输入验证字段错误；真实联调时断开后端验证连接错误提示。演示数据不是工艺依据。

## 待联调与可逆选择

厂内环境与身份来源、AI API、现有工艺系统回执、解析样件及工艺卡、规则和资源台账均待提供；真实业务字段不能由演示推定。当前选用请求头模拟身份、隔离的演示写表和固定 AI 响应；这些都是开发用途的可替换选择。业务状态、正式业务接口和权限细节按开发文档后续任务实现。
