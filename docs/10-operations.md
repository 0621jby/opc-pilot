# 运行、部署与故障排查

## 本地或单机部署

按本地运行说明启动 PostgreSQL、应用和 Worker。生产构建使用 `pnpm build`，它生成 `.next/standalone`，加入静态资源和 PDF 解析运行依赖，并移除构建器复制到输出中的环境配置。使用 `pnpm start` 本机运行生成包，或将整个 Standalone 目录交给 Node.js 24 服务管理器。为 Web 和 Worker 分别配置同一个已迁移的 PostgreSQL。[本地运行说明](../README.md)

| 环境或入口 | 用途 |
| --- | --- |
| Web 的 `DATABASE_URL`、`AUTH_SECRET`、`APP_URL` | 数据库连接、会话签名、应用访问地址。线上地址使用 HTTPS。 |
| `pnpm db:migrate` | 发布时在 Web 和 Worker 接入之前应用迁移。 |
| `pnpm db:seed` | 注册岗位目录，Worker 启动时写入提示词和可执行状态。 |
| `pnpm worker` | 启动执行器。可运行多个实例，每工作流按设定的并行上限领取。 |
| `WORKER_CONCURRENCY`、`WORKER_POLL_INTERVAL_MS` | Worker 每进程并发（1–4）及空闲轮询时间。 |
| `GET /api/health`、`GET /api/health/ready` | Web 存活和数据库就绪检查。 |
| 环境状态页 | 登录后查看 Worker 的最近心跳。 |

容器方案见仓库的 `Dockerfile` 和 `compose.yaml`。Compose 包含数据库、一次性迁移、Web 与 Worker，默认绑定本机端口。镜像运行和外部 TLS 仍需在目标环境验收。公开部署前配置入口 TLS、账号注册策略、异常告警、数据备份及恢复测试。邮箱验证、密码找回和团队邀请属于后续范围。

## 配置真实 OpenAI

默认执行模式为演示。操作者先注册自有账号，从自己的 `GET /api/auth/get-session` 获取 `user.id`，再把允许使用模型费用的账号 ID 配置到 Web 和 Worker。配置变更后重启两个进程。

```dotenv
AI_PROVIDER=openai
OPENAI_MODEL=<支持 Structured Outputs 的模型 ID>
OPENAI_API_KEY=<运行时密钥>
OPENAI_INPUT_USD_PER_MTOK=<输入每百万 Token 的美元价格>
OPENAI_OUTPUT_USD_PER_MTOK=<输出每百万 Token 的美元价格>
OPENAI_PRICE_VERSION=<价格版本，例如模型名加日期>
AI_LIVE_ALLOWED_USER_IDS=<已授权 user.id，逗号分隔>
```

配置价格时使用所选模型的全额输入与输出单价。应用记录当前定价版本及估算费用。实际账户账单由供应商计算。真实调用会使用匹配任务的项目简报、记忆、来源和成果。创建工作流时需要明确同意并设置本次预算。供应商侧预算和告警也可在 OpenAI 项目中配置。[开发者快速入门](https://developers.openai.com/api/docs/quickstart) · [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) · [API 计价](https://developers.openai.com/api/docs/pricing)

调用前按估算上界预留，供应商报告用量后结算。连接超时或用量未知时保留预留额度。流程中的调用最多 42 次，包含修复及重试。模型与计价配置要匹配已排队工作流，且发起者要保有授权。演示运行无需 OpenAI 密钥。V1 的真实 HTTP 适配器已通过模拟 HTTP 契约测试，连接用户账号的小预算联调需要按上述方式配置。

## 备份与恢复

项目、会话、工作流、成果和提取的知识库正文均位于 PostgreSQL。生产使用数据库服务的计划备份与恢复能力，或按 PostgreSQL 文档使用 `pg_dump` 与 `pg_restore`。按访问控制保管备份及会话密钥，恢复到独立目标库，核查迁移、待审批任务、历史版本与资料检索，再切换服务连接。[PostgreSQL 备份与恢复](https://www.postgresql.org/docs/18/backup.html)

本地可运行 `pnpm test:backup`。此脚本创建两套隔离 PostgreSQL 实例，在短暂停库后复制一份物理备份，再启动恢复实例检查项目、成果和待审批状态。检查要求 55434 与 55435 空闲，使用相同大版本的本机数据库二进制。

## 常见故障

| 现象 | 处理 |
| --- | --- |
| 队列停在待执行 | 查看环境状态及 Worker 日志，确认与 Web 使用相同数据库。未结束的任务在进程恢复后重新领取。 |
| 工作流暂停或待审批 | 恢复工作流，或查看并决定绑定的当前成果版本。 |
| 输入已过时 | 先核对上游当前版本，再在对应任务发起重跑。 |
| 旧审批返回冲突 | 进入当前任务查看最新审批与成果。 |
| 真实模式未出现 | 检查服务端环境配置、账号授权和真实模式 Worker。 |
| 调用额度不足或计价不一致 | 检查运行记录的额度预留与模型或价格版本。调整配置后按需要重新创建工作流。 |
| PDF 无法提取 | 确认是可选中文本、未加密、60 页及 2 MB 以内的 PDF。扫描件可先在本地完成 OCR。 |
| 生产 HTTP 503 | 确认数据库可连接、凭证正确、迁移已应用，并查看脱敏请求 ID 与后台日志。 |

日志使用请求、任务和运行标识及稳定错误码。遇到 Worker 失联时记录未确定费用。恢复机制保证旧租约的结果无法推进流程，外部供应商最终是否计费由其响应和账单确定。
