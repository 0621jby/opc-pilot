# OPC Pilot

面向一人公司（One Person Company）的本地经营工作台。用一条业务记录串起客户跟进、报价、签单、项目交付、收款和复盘。

![OPC Pilot 工作台，图中均为内置示例数据](docs/v3/dashboard.png)

## 快速启动 V3.2 本地版

准备 Node.js 24 和 pnpm 11.25.0，在项目根目录运行以下命令。Windows 上已安装依赖时也可直接双击 `启动 OPC Pilot.cmd`。

```powershell
pnpm install --frozen-lockfile
pnpm pilot
```

首次启动会创建独立的本地 PostgreSQL 数据库，执行迁移并构建应用。看到就绪提示后，打开 [登录与注册](http://127.0.0.1:3370/login)。按 Ctrl+C 停止。已有正式数据的用户升级前请先停机并备份整个 `.local/pilot/` 目录，包括 `runtime.json`。

### 使用 AI 助手

登录后打开 [AI 助手](http://127.0.0.1:3370/dashboard?view=assistant)，或在业务详情点「问 AI」。右上角显示模型名和「本机」时，提问会调用本机模型。总经理梳理优先事项，销售顾问整理商机、拆分报价，项目经理识别交付风险、拟定里程碑，财务助理核对收支和待收款。草稿需人工确认。对话只在当前页面保留，切换岗位、业务范围或回答方式会清空。

启动器会检测已有的 Ollama 和受支持的本地模型，优先使用 `qwen3.5:4b`。不会自动下载模型或使用云端 API。没有可用模型时可以使用数据分析。若要明确关闭模型，请在启动前设置 `$env:OPC_LOCAL_AI = "off"`。详见 [本机 AI 运行与验收说明](docs/v3/assistant.md)。

- **离线与示例**　[示例工作台](http://127.0.0.1:3370/demo) 和 `dist/OPC Pilot 演示.html` 使用独立数据，仅提供数据分析。离线文件可通过 `pnpm demo:build` 重新生成。示例修改仅保留在当前标签页。
- **正式使用**　注册后从空白工作台起步。报价可留存多个版本、打印或保存为 PDF。签单后跟踪分期、里程碑、返修和验收。收支按人民币分记录，错误流水通过冲正更正，可导出 CSV。
- **数据边界**　应用仅监听本机，数据与随机凭据位于 `.local/pilot/`，与旧版开发库分开。GitHub 仅保存项目文件。实际使用时请停机后将整个数据目录另行加密备份，切勿提交到公开仓库。
- **运行范围**　经营助手与原有研发工作流各自独立。研发工作流默认模拟运行，代码执行关闭。沟通稿可复制、修改，需自行发送。账本仅记录收支，不发起转账。

运行 `pnpm pilot:verify` 可在隔离测试库执行回归。运行 `pnpm pilot:ai-check` 可单独验证本机模型，要求应用已能发现受支持的模型。浏览器测试需要 Chrome 或 Playwright Chromium。此前版本见 [V3 阶段记录](docs/v3/verification.md)。

## 研发协作与兼容模式

以下为独立配置的研发模式，使用另一套端口和数据库。使用上方 V3 启动器时无需重复执行。

V1 本地版覆盖注册、项目管理、AI 岗位协作、人工审批、项目记忆、成果版本和知识库。演示模式可完成完整流程。真实 OpenAI 适配器可由运营者在运行时配置。

V1.1 在项目中加入代码工作台。从已有开发计划发起任务，固定仓库提交，在独立副本中执行，审查改动和测试结果后导出补丁。启动本地数据库后，在另一个 PowerShell 运行 `pnpm workbench:start`。环境检查使用 `pnpm workbench:check`。[本地工作台启动和试用说明](docs/v1.1/07-code-workbench.md)

### 历史设计与验收

1. 阅读 [工作区检查和阶段报告](docs/01-workspace-audit.md)，了解已验证的环境与限制。
2. 阅读 [架构设计](docs/02-architecture.md)，审核模块边界、工作流、审批和数据模型。
3. 阅读 [V1 交付与验收报告](docs/08-v1-acceptance.md) 查看端到端结果。
4. 查看 [运行与部署](docs/10-operations.md) 配置真实模型、备份和恢复。

标准工作流为总协调官计划 → PRD 审批 → 市场报告审批 → 架构与接口审批 → 开发分解与测试计划 → 执行路线图。也可以独立运行某个岗位。

### 手动启动研发环境

需要 Node.js 24、pnpm 11.25.0。依赖版本固定在 package.json 和 pnpm-lock.yaml。以下命令均在仓库根目录执行；PowerShell 如遇脚本执行策略限制，使用 `pnpm.cmd`。

```powershell
pnpm install --frozen-lockfile
pnpm db:generate
pnpm db:local
```

`db:local` 会启动真实 PostgreSQL 18，监听 `127.0.0.1:55432`，数据位于 `.local/postgres`。首次运行生成随机密码并创建被 Git 忽略的 `.env`；已有 `.env` 会保留，请勿预先复制带占位密码的示例文件。保持这个终端打开。

Windows 中文路径通过临时目录中的 ASCII junction 兼容，数据仍在项目内；不安装系统服务，不创建系统用户。`embedded-postgres` 是仅供开发的第三方二进制分发依赖，生产使用单独管理的 PostgreSQL。

在另一个终端执行：

```powershell
pnpm db:migrate
pnpm db:seed
pnpm dev
```

打开 [OPC Pilot 本地工作台](http://127.0.0.1:3000)，创建账号后即可建项目。`db:local` 会为缺少会话密钥的 `.env` 生成 `AUTH_SECRET`。使用已有数据库的开发者在设置好 `.env` 后执行 `pnpm auth:configure`。请保持 `APP_URL` 与访问端口一致；对外域名必须使用 HTTPS。

在第三个终端启动后台任务执行器。

```powershell
pnpm worker
```

打开项目详情中的「进入工作流」，选择「完整创业工作流」和「演示模式」。查看当前成果并逐项批准，或填写修改意见后重跑单个任务。完成后从「成果」导出 Markdown。`pnpm worker:check` 可以验证 Worker 与数据库连通性。结束开发时按 Ctrl+C 停止相关进程，项目数据保存在本地数据库。

如果使用已有 PostgreSQL，复制 `.env.example` 为 `.env` 并配置专用开发库的 DATABASE_URL，跳过 `db:local`。不要将测试配置指向生产实例。

### 分项验证命令

```powershell
pnpm typecheck
pnpm test
pnpm test:integration
pnpm build
pnpm test:smoke
pnpm test:e2e
pnpm test:backup
```

- 单元测试覆盖配置、请求来源、输入与错误脱敏。
- 集成测试需要本机 PostgreSQL 账号具备创建测试数据库的权限。脚本创建随机 `opc_test_*` 数据库，应用迁移，测试结束后仅删除该库，不重置开发库。
- HTTP 冒烟：需先构建并启动数据库；临时使用 3100/3101 端口，验证生产 HTML/CSS、健康检查和数据库不可用时的 503，结束后停止临时 Web 进程。
- Playwright 需要先构建并启动数据库。脚本启动独立 Worker 和 3200 端口的 Standalone Web，使用隔离测试库。优先使用本机 Chrome，也可通过 `pnpm exec playwright install chromium` 下载测试浏览器，或设置 `PLAYWRIGHT_CHROME_PATH`。
- 备份演练在 55434 和 55435 两个临时端口启动独立数据库，从冷备份恢复项目、成果和待审批状态。
- `pnpm db:seed --demo` 显式导入标记为演示的项目与不可登录用户。默认 Seed 只创建禁用的岗位目录，不产生模拟运行记录；重复 Seed 不覆盖人工修改。
- `pnpm verify` 串联 V1 的 64 项回归、类型检查、构建、迁移及 V1.1 任务、Windows 进程和浏览器测试。真实 Codex 付费用量验收单独通过 `pnpm test:factory:live` 发起，须先配置专用登录。

## Docker 开发配置（尚未实机验证）

已提供 Dockerfile 和 compose.yaml，本机没有可用 Docker 命令，因此没有执行镜像构建和 Compose 验证。不要将其描述为已验证的部署方案。

安装 Docker 后，先在被忽略的 `.env` 中设置专用 `POSTGRES_PASSWORD`（建议随机十六进制，避免 URL 转义问题），执行 `pnpm auth:configure`，关闭占用 55432 的项目内数据库，再运行：

```powershell
docker compose --profile app up --build
```

Compose 使用独立命名卷。迁移成功后启动 Web 和 Worker。`docker compose down` 保留数据卷。生产运行条件和外部上线前的检查见部署文档。

## 目录与故障排查

| 路径 | 内容 |
| --- | --- |
| src/app、src/components | 登录、工作台、项目管理页面及 API |
| src/lib、src/worker | 配置、数据库客户端、任务领取、Worker 心跳 |
| src/modules/auth、src/modules/projects | 数据库会话、项目授权、生命周期与工作台聚合 |
| src/modules/agents、src/providers | 岗位注册、结构化输出、演示与 OpenAI 适配器 |
| src/modules/workflows、approvals、brain、artifacts、knowledge | 调度、审批、决策记忆、成果和资料检索 |
| prisma | 数据模型、迁移、幂等 Seed |
| scripts | 本地 PostgreSQL、隔离数据库测试和 HTTP 冒烟 |
| tests | 单元、数据库集成及 Playwright 测试 |
| docs | 架构、阶段计划、报告与 API 说明 |

接口文档包括 [健康检查](docs/05-api-foundation.md)、[认证与项目](docs/07-api-projects.md) 和 [协作 API](docs/09-api-collaboration.md)。

- 数据库 503：检查数据库进程、DATABASE_URL 和 `pnpm db:migrate`。
- 55432 被占用：先停止占用该端口的开发实例；启动器不会接管或删除其他数据库。
- 已有 `.env` 仍为示例密码：修正自己的连接配置。启动器不会覆盖已有凭证。
- 中文路径启动失败：检查临时目录是否为 ASCII 路径、junction 创建权限，或使用 Docker。
- 沙箱中的 `connect EACCES`、符号链接 `EPERM` 或 Turbopack 子进程连接失败：需要允许本机端口/链接/编译子进程；普通终端不受 Codex 沙箱限制。
- 构建脚本被包管理器阻止：保留仓库中的 pnpm-workspace.yaml 许可配置，不使用 `--ignore-workspace` 进行安装。仅允许文件中列出的构建依赖。
- 集成测试 CREATE DATABASE 被拒绝：为独立本地测试账号提供建库权限；不要放宽生产账号权限。

## 工程约定

- 使用 pnpm，初始化时提交唯一锁文件并锁定实际验证的依赖版本。
- Web 与 Worker 共用业务模块和数据库，Worker 独立进程运行。
- 所有业务数字来自数据库；Mock Provider 的演示标记必须贯穿运行记录、成果和界面。
- AI 提案、人工审批和正式项目决策分开保存。
- 模型密钥只在服务端使用，真实凭证不得写入 Git。
- 实时模型调用要求运营者授权账号、配置计价参数，并由发起者确认项目数据外发和预算。

## 已完成与未完成

| 范围 | 状态 |
| --- | --- |
| 工作区、工具链检查 | 已完成；数据库服务检查受权限限制 |
| 架构、数据关系、状态机、阶段验收设计 | 已形成设计基线 |
| Next.js 页面、健康 API、PostgreSQL、Prisma 迁移、Seed、Worker 心跳 | 已实现并通过本地验证 |
| 注册、登录、退出、项目权限、项目管理、Dashboard | 已实现并验证 |
| AI 岗位、调度与重试、记忆与人工审批、成果与导出 | 已实现并通过演示流程验收 |
| 知识库 | 已验证 UTF-8 TXT、Markdown 与文本 PDF 提取和引用，扫描件需要先完成 OCR |
| OpenAI | 已实现适配器与预算、调用记录，测试使用模拟 HTTP 响应 |
| Docker 配置 | 已提供，未实机验证 |
| 邮箱验证、密码找回、成员邀请和公开部署 | 后续上线范围 |
| V1.1 代码工作台 | 本机仓库与固定提交、Codex CLI 适配、候选测试、人工审查和补丁导出；真实执行需专用登录及 Windows 隔离验证 |
| GitHub、自动化、计费和员工市场 | 后续产品版本 |

## V2 第一轮 · 从想法创建本地应用

使用独立代码工作台并配置专用登录后，`/projects/new` 会显示「从想法开始」。支持本机 Codex 整理需求、用户确认规格、从零生成隔离的 Web 应用、独立业务验收、运行预览、候选审批和源码 ZIP 交付。首轮生成原生 HTML/CSS/JavaScript 应用，不安装外部依赖。

完整启动方式、使用步骤和当前限制见 [本地应用交付说明](docs/v2/01-local-app-delivery.md)。新增检查为 `pnpm test:apps`，真实本机 Codex 验收单独运行 `pnpm test:apps:live`。DeepSeek 规划接入尚未完成，本轮规划复用已登录的本机 CLI。

