# OPC Pilot 架构设计草案

状态：第一阶段设计基线；阶段 2 已实现数据库与运行基础，其余业务按阶段推进。日期：2026-11-12。

## 1. 范围与实施顺序

V1 首先实现 CEO、产品经理、市场研究员、技术架构师、开发工程师，即 CEO 加四个核心专业岗位。所有岗位通过统一 Registry 注册，分别保存职责、输入输出 Schema、提示词版本和允许的工具。

需求同时包含“四个核心员工”和“测试工程师生成测试计划”。按以下顺序兼容两者：先以四岗跑通协作闭环，再在 V1 最终验收前通过同一注册机制加入轻量测试工程师。软件自身的自动化测试从阶段 2 开始，不等待测试 Agent。UI/UX、增长、商业分析及自定义员工市场后续扩展。

以任务书第六节为首条标准流程：CEO 提议计划 → 产品经理生成 PRD 并审批 → 市场报告并审批 → 架构/数据库/API 设计并审批 → 开发任务与计划 → 测试计划 → CEO 汇总执行路线图。规划中的依赖为 DAG，最初模板为顺序执行。

CEO 负责提出结构化任务图；服务端验证 Agent 能力、项目归属、无环依赖、预算及必须审批节点后才落库。CEO 不能修改真实执行状态，也不能代表其他岗位提交成果。首次生成计划时一并展示预计调用上限，由用户启动执行。

V1 交付开发计划和测试计划。实际写代码、运行项目测试、GitHub 操作和部署属于后续外部工具集成，不将生成的“测试计划”展示成已经执行的“测试报告”。

## 2. 运行架构

```mermaid
flowchart TD
    UI[Next.js 页面] --> WEB[认证与服务端 API]
    WEB --> DOMAIN[模块化业务服务]
    DOMAIN --> DB[(PostgreSQL)]
    WORKER[独立 Node.js Worker] --> DB
    WORKER --> ORCH[Workflow Orchestrator]
    ORCH --> RUNTIME[Agent Runtime 与 Registry]
    RUNTIME --> BRAIN[Project Brain 与版本化输入]
    BRAIN --> DB
    RUNTIME --> PROVIDER[Provider Adapter / Mock]
    PROVIDER --> MODEL[外部模型 API]
    ORCH --> RESULT[成果 / 审批 / 审计服务]
    RESULT --> DB
    WEB --> RESULT
```

Web 与 Worker 同仓库、同一领域模块、独立进程。HTTP 请求只鉴权、校验、写入任务并返回运行 ID；不依赖请求结束后的未等待 Promise，也不把长模型请求放在数据库事务里。

数据库为状态事实来源。前端初期轮询，刷新页面从服务端重新读取；后续按需引入 SSE。暂停只停止领取新任务；已在执行的模型调用尽力中止，可能仍产生费用。取消后迟到的输出不能成为正式成果。

PostgreSQL 行锁用于任务领取，采用短事务与 `FOR UPDATE SKIP LOCKED`，领取后立即释放锁，再执行外部调用。[PostgreSQL 官方文档](https://www.postgresql.org/docs/18/sql-select.html)说明该机制适用于多个消费者访问队列式数据；业务上的重试和去重仍需应用实现。

## 3. 规划目录

以下目录是目标结构；当前基础工程已创建，完整实现状态见 README，尚未实现的模块不创建空壳冒充功能。

```text
opc-pilot/                     # 逻辑仓库名；当前工作区根目录直接作为仓库根
├── src/
│   ├── app/                   # 页面、布局与 API 路由
│   ├── components/            # UI 组件与业务组件
│   ├── modules/
│   │   ├── auth/              # 会话、工作区成员、项目权限
│   │   ├── projects/
│   │   ├── agents/            # 注册、提示词、Runtime、Schema
│   │   ├── workflows/         # DAG、状态机、领取、重试
│   │   ├── brain/
│   │   ├── approvals/
│   │   ├── artifacts/
│   │   ├── knowledge/         # P1
│   │   └── audit/
│   ├── providers/             # Mock 与真实模型适配器
│   ├── tools/                 # 外部工具接口；V1 不启用代码执行
│   ├── worker/                # 入口、心跳、领取和停机恢复
│   └── lib/                   # 数据库、服务端配置、日志
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts
├── tests/
│   ├── unit/
│   ├── integration/           # 使用真实 PostgreSQL
│   └── e2e/
├── docs/
├── .env.example
├── compose.yaml
├── Dockerfile
├── package.json
├── pnpm-lock.yaml
└── README.md
```

## 4. 数据关系与隔离

| 实体 | 关键关系及约束 |
| --- | --- |
| users、sessions、accounts | 采用维护中的认证库；会话撤销、Cookie 安全配置、服务端鉴权 |
| workspaces、workspace_members | 用户与工作区多对多；角色决定创建项目与管理成员权限 |
| projects、project_members | 项目属于工作区；显式成员授权，不因同属工作区就默认读取全部项目 |
| agents、agent_prompt_versions | 注册信息与不可变提示词版本分开；运行固定具体版本 |
| workflow_runs | 项目、计划版本、状态、暂停标记、预算、并发上限、执行模式 |
| tasks、task_dependencies | 任务属于项目及工作流；依赖不得跨工作流、不得成环 |
| agent_runs | 一次尝试对应一条记录：任务、attempt、输入快照、Provider、提示词版本、状态、错误、租约和耗时 |
| model_calls | 每次真实或 Mock 调用单独记录；包括格式修复调用、Token、计费口径、未知费用状态 |
| artifacts、artifact_versions | 成果身份与不可变版本分离；版本关联真实生成运行或人工编辑者 |
| task_inputs | 记录每个任务消费的具体成果版本，支持追溯和下游失效判断 |
| approvals、approval_items | 审批请求关联任务修订号和固定成果版本集合；仅审批当前有效请求 |
| project_memory、memory_revisions | 分类、来源、内容、可选置信度、状态、历史修订；批准决策关联审批及成果版本 |
| activity_logs | 记录身份、操作、对象、请求 ID、脱敏后的变更，不写密钥或默认记录全文提示词 |
| knowledge_documents、knowledge_chunks | P1；项目归属、文件元数据、解析状态、来源页码或段落 |

业务表包含必要的 created_at、updated_at 和状态；事件及不可变版本以追加写入为主，保留 created_at。所有项目内数据携带 project_id；必要时冗余 workspace_id 并以复合外键保证一致，不能仅相信客户端提交的归属字段。

每次 API、导出、后台领取与检索都校验归属。通过复合外键/唯一约束避免跨项目关联，通过服务端授权防止越权读取。测试必须覆盖更换 URL、任务 ID、成果 ID 后访问其他项目失败。

删除项目需要服务端鉴权和确认参数。先取消工作流并软删除；清理过期数据属于独立受控流程。仅弹前端确认框不构成服务端保护。

## 5. 工作流状态与恢复规则

不同对象分别建模，避免用一个 status 字段混合调用成功、审批成功和业务完成。

| 对象 | 状态 |
| --- | --- |
| workflow_run | pending、running、waiting_approval、paused、completed、failed、cancelled |
| task | pending、running、waiting_approval、approved、rejected、completed、failed、cancelled |
| agent_run | pending、running、succeeded、failed、cancelled、interrupted |
| approval | pending、approved、rejected、superseded |

任务正常路径：`pending → running → waiting_approval → approved → completed`；无审批任务为 `pending → running → completed`。approved 是已取得当前版本审批、待完成决策写入和收尾的状态；可在同一事务内完成到 completed 的转换，并保留两条状态事件。

驳回路径：`waiting_approval → rejected`；收到人工修改意见或重生成指令后，增加任务修订号、新建 agent_run，再回到 pending。失败重试仅处理可重试错误，保留全部尝试；超过次数或预算则 failed。用户可取消未终结工作流。

执行规则：

1. 仅领取依赖 completed、输入版本有效、项目有效、未暂停且有预算的任务；关键审批要求由服务端策略控制，不能被模型的 requires_approval=false 取消。
2. 领取时写入 lease_owner、lease_expires_at、递增的 fencing_token；Worker 定期续租。结果提交须匹配当前 token、任务修订号、状态和输入版本，拒绝旧 Worker 迟到写入。
3. Worker 崩溃后回收过期租约并标记旧尝试 interrupted；重试采用退避、随机抖动与最大次数。不能承诺模型调用 exactly-once，连接中断后可能重复计费。
4. 用幂等键与唯一约束防止同一尝试重复创建成果、审批和事件；预算先预留，调用完成后结算。未知 Token 或费用记录为 unknown，不填 0 冒充免费。
5. 可重试错误包括临时网络错误、限流和部分服务端错误；鉴权失败、非法计划、权限错误不盲目重试。
6. 单节点重跑只重新执行选定节点，旧版本保留。其下游任务标记输入失效，撤销未完成的旧审批并阻止继续执行；已完成下游成果保留但标为过时，不能默认为符合新上游版本。
7. CEO 汇总从真实任务、运行和审批状态读取；存在失败或阻塞时如实显示，不能虚构交付完成。

## 6. 审批、成果与项目记忆

成果正文以不可变版本保存。用户编辑或重新生成都会创建新版本，新版本需要新审批；历史批准只证明旧版本获批。审批动作通过事务检查当前请求、版本、权限和乐观锁，重复提交返回已有结果；冲突返回明确错误。

批准事务同时写入审批结果、关联版本、正式决策记忆、任务事件与后续可执行状态，避免“已批准但永不继续”。一组架构、数据库及 API 成果可在同一个请求中审批，所有版本 ID 必须固定。

记忆类型沿用任务书：project_fact、user_preference、constraint、approved_decision、assumption、open_question、milestone、historical_summary。保存 memory_id、project_id、content、source、可选 confidence、status、时间及来源版本。

AI 产生的记忆候选先标为 proposed；只有有效的人类审批才能创建 approved_decision。用户可以编辑、删除记忆，但修改正式决策须创建替代提案并重新确认，原批准版本保留在审计记录中。删除/替代被任务消费的记忆要触发输入失效，不能静默改变已执行任务的上下文。

Runtime 输入包括用户目标、有效约束、已批准决策和明确绑定的前序成果版本；记录实际使用的输入快照/来源 ID。初期按类别、状态和关键词检索，设置上下文 Token 上限；摘要不得覆盖原始决策或引用。

## 7. Agent 与 Provider 协议

AgentDefinition 至少包含 id、role、capabilities、prompt_version、input_schema、output_schema、allowed_tools。AgentInput 包含服务端生成的项目/任务标识、指令、约束、已批准输入版本、记忆和来源。

AgentOutput 沿用任务书的 agent_id、task_id、status、summary、deliverables、facts、assumptions、open_questions、risks、requires_approval，并为各字段定义 Zod Schema。每个岗位进一步限定成果种类和必需内容。ID 必须与服务端上下文一致；模型输出的 status 只表示报告状态，真实任务状态由协调器决定。

facts 必须提供可验证的 source_id；引用只能指向检索工具真实返回或用户提供的来源。没有检索能力时，市场分析中的结论标为推断/待验证，不能伪造引用或宣称事实验证完成。

输出依次经过 JSON 解析、Schema、业务约束校验；允许一次受预算控制的格式修复调用，仍失败则保留脱敏错误记录，不创建正式成果。结构校验通过不等于内容质量通过，还要检查岗位必需项与来源，再进入人工审批；不合格的内容按有上限的返工策略执行。

Provider 接口传入模型配置、消息、输出 Schema、超时与取消信号，返回结构化候选、供应商请求 ID、用量和错误类别。供应商密钥仅在服务端环境或密钥存储中读取；不使用 NEXT_PUBLIC 前缀，不进入前端包。

Mock 为独立 Provider，运行及导出成果均带演示标记，计入 mock 调用而非真实 AI 调用。真实 Provider 失败不能静默回退到 Mock。成本基于有版本和币种的定价配置估算，缺少定价或用量则显示未知。

## 8. 安全与运营基础

- 认证使用维护中的库；Cookie 配置 HttpOnly、Secure（生产）和合理 SameSite，写接口校验来源/CSRF。
- 服务端统一授权及输入校验；用户、项目和 Provider 维度限流，预算及并发限制持久化。
- 不默认记录完整模型上下文，日志脱敏并携带 request_id、workflow_id、run_id。
- 知识库阶段校验文件大小、MIME/内容类型及项目归属；解析隔离，禁止路径穿越、脚本执行和任意 URL 抓取。
- 上传文件和模型输出属于不可信内容，不能更改系统权限、审批政策或工具许可。
- V1 工具白名单不包含 shell、文件删除或对外发布。未来执行器使用隔离环境、受限网络、权限凭证和操作审批。
- 生产发布门槛包含数据库备份及恢复演练、迁移发布流程、错误监控和数据保留策略；商业化支付与套餐后续扩展。

