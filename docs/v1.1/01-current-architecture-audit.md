# OPC Pilot V1.0 架构审计

审计日期为 2026-11-16（Asia/Shanghai）。范围为当前工作区、实际构建包、数据库和回归测试。V1.1 在本阶段仅完成审计、设计和 Git 基线。

## 当前运行结构

OPC Pilot 是一个模块化单体。Next.js Web 和独立 Node.js Worker 使用同一份代码、模块和 PostgreSQL 数据库。Web 接收用户请求、读取业务状态和登记任务。Worker 领取任务，运行岗位，提交成果并更新持久化状态。Web 或 Worker 重启后，项目数据和任务状态仍从数据库读取。

| 目录或文件 | 实际职责 |
| --- | --- |
| `src/app/(workspace)`、`src/components` | Next.js 16.4.6 App Router 页面、工作区和交互组件。React 19.3.1、TypeScript、Tailwind CSS 4.3.5。 |
| `src/app/api`、`src/modules/auth`、`src/lib/http.ts` | Route Handlers、Better Auth 1.7.22 数据库会话、输入体积和参数校验、写请求 Origin 检查、按用户限流、私有响应。 |
| `src/modules/projects`、`prisma/schema.prisma` | 项目和看板按显式项目成员身份查询，角色为 owner、editor、viewer。编辑有版本控制，归档和删除有状态约束。数据层为 Prisma 7.10.1 和 PostgreSQL 18。 |
| `src/modules`、`src/providers` | 领域服务、岗位契约及模型适配器。项目、记忆、成果、审批和知识读取均经过项目范围校验。 |
| `src/worker`、`src/modules/workflows` | PostgreSQL 领取、任务依赖、运行记录、租约和进度。另有数据库就绪和 Worker 心跳查询。 |
| `scripts`、`tests` | 构建和运行、独立测试库、Chrome、冒烟、备份恢复。测试入口使用锁定的 pnpm。 |
| `Dockerfile`、`compose.yaml` | Web Standalone、Worker、迁移目标和 PostgreSQL 服务。Compose 默认映射到回环地址。 |

## 复用判断

| 模块 | 当前机制与验证点 | V1.1 处理 |
| --- | --- | --- |
| 认证、项目和 API | `api-context.server.ts` 获取会话、校验来源并消耗配额。项目服务根据成员关系和角色授权。跨账号隐藏、只读权限、并发编辑都有回归测试。 | 新入口沿用相同会话、项目级授权、限流和错误格式。代码执行授权另限项目负责人和已配置的本机执行权限。 |
| AI Provider | `src/providers/{config,types,openai,mock}.ts` 提供演示和真实 OpenAI Responses 接口。岗位输出有 Zod 校验，模型调用有超时、限流和用量不确定状态。真实模式有用户授权、数据外发同意及预算预留。 | 保留 Model Provider 用于成果生成。代码执行接口使用独立的授权、运行状态和费用范围。 |
| 六个岗位 | `catalog.ts` 定义总协调官、产品经理、市场研究员、技术架构师、开发工程师、测试工程师。`registry.ts` 登记提示词版本，`contracts.ts` 校验岗位产物和引用。市场事实以项目资料为源。 | 全部复用。开发工程师继续提供开发计划，测试工程师继续提供测试计划，由负责人选择交接成果。 |
| Workflow Engine | `plan.ts` 校验 DAG 和必审依赖，完整链路为总协调官计划、PRD、市场、架构、开发与测试计划、路线图。开发与测试计划可并行。`queue.ts` 使用 `FOR UPDATE OF p SKIP LOCKED` 领取，任务有修订、租约和 fencing token。`execute.ts` 保存实际执行和输入，事务拒绝迟到结果。 | 保留各节点、重跑和调度语义，复用 Worker 进程和领取模式。外部进程启动及文件副作用需要单独的中断与对账状态。 |
| Approval Engine | `approvals/service.ts` 将审批绑定任务修订和确切的 `ApprovalItem` / `ArtifactVersion` 集合。状态、正式记忆、活动和工作流更新同一事务提交。重复批准与过期版本各有回归覆盖。 | 复用项目锁、审批交互、活动记录和并发校验理念。代码审批绑定独立候选及测试证据，保留现有成果审批边界。 |
| Project Brain | `brain/service.ts` 处理检索、记忆修订和删除。`workflows/context.ts` 构造有体积上限的项目上下文并绑定读取过的版本。数据库要求正式决策引用实际批准记录，人工编辑有类型限制。 | 按需读取已确认约束及获批成果的确切版本，先向用户预览会发送的数据。代码审批只提交代码审查记录。 |
| Deliverables | `artifacts/service.ts` 支持创建、复制、查看和新版本编辑。`artifacts/export.ts` 导出 Markdown。数据库保护版本不可变，输入失效会阻止下游采用过时成果。 | 用 `ArtifactVersion` 作为开发交接来源。Git 候选、补丁和实跑结果保留独立证据。 |
| Knowledge Base | `knowledge/parse.ts`、`search.ts`、`service.ts` 处理 UTF-8 TXT、Markdown 和文本 PDF。PDF 在线程中限资源解析，引用来自同项目片段或页码。 | 现有资料检索足以支持规划。首版执行只接受明确选中的上下文和授权仓库快照。 |

## 数据、部署和现有边界

- 数据模型覆盖用户和会话、工作区和项目成员、岗位、工作流与任务依赖、运行和调用、成果版本、审批项、记忆修订、知识文档和活动。关键引用有复合外键和数据库约束。项目锁用于协调同一项目内的状态变化。
- 迁移共四份。基础结构、数据库约束、项目版本和限流、工作流执行字段依次落库。本轮对开发库执行迁移状态和结构比对，并在隔离库应用全量迁移两次。详见[回归基线](02-regression-baseline.md)。
- Standalone 构建加入静态资源和 PDF 依赖，并清理被构建过程复制的运行环境文件。本轮用本机 Chrome 访问实际构建包，另检查正常和数据库故障时的健康端点。
- 当前 Worker 的租约恢复适用于具有数据库提交防护的模型任务。代码执行会启动操作系统进程并修改文件。仅有旧 Worker 的 fencing token 无法证明外部进程已经退出，也无法撤销其文件写入。
- 本轮确认了本机 Codex 帮助和 PostgreSQL 环境。Docker 与 WSL 可用运行环境、付费 Responses API、Codex 真实执行和公网部署属于单独验收项。生产注册、邮件验证和找回密码的缺口已列在 V1 运维文档中。

[Prisma Schema](../../prisma/schema.prisma) · [现有协作 API](../09-api-collaboration.md) · [V1 运行与部署](../10-operations.md)
