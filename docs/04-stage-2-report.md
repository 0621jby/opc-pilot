# 阶段 2 实施报告

日期：2026-11-12（Asia/Shanghai）。范围：基础工程、数据库和测试基础。

## 交付结果

已初始化 Git 仓库（未创建提交）、pnpm 工程和精确版本锁文件；已有 Next.js 16.4.6、React 19.3.1、TypeScript 5.9.3、Prisma 7.10.1、Tailwind CSS 4.3.5。版本通过实际安装与构建验证，没有跟随 Prisma 8 的预发布版本。

页面提供真实 Web/数据库健康检查、错误状态与重试按钮。无业务数据在未认证页面展示。API Key 尚未配置，未调用真实模型、未产生模型费用。

Worker 是独立进程，连接同一数据库写入心跳；单次检查模式验证后退出。任务领取、租约恢复和 Agent 执行尚未实现。

## 修改文件与理由

| 文件范围 | 内容与理由 |
| --- | --- |
| package.json、pnpm-lock.yaml、pnpm-workspace.yaml、tsconfig、Next/PostCSS 配置 | 固定依赖、明确允许执行的依赖构建脚本，提供可复现入口 |
| src/app、src/components、components.json | 基础样式与组件、环境检查页面、健康 API |
| src/lib | 服务端配置验证、Prisma PG 适配器与共享数据库客户端、健康检查 |
| prisma/schema.prisma、prisma/migrations | 用户/工作区/项目、任务、运行、成果版本、审批和记忆等实体；复合外键防止跨项目关联 |
| prisma/seed*、src/modules/agents/catalog.ts | 幂等禁用岗位目录；显式 --demo 才导入演示项目，不创建虚假任务成果 |
| src/worker | 独立进程心跳，明确标记 heartbeat_only |
| scripts/local-postgres.ts、postgres-runtime.ts | 项目内真实 PostgreSQL、随机凭证、中文目录兼容，不安装系统服务 |
| scripts/integration-test.ts、scripts/smoke-test.ts、tests、vitest.config.ts | 隔离测试数据库、自动清理本次测试库、真实 HTTP 测试 |
| Dockerfile、compose.yaml、.dockerignore、.env.example、.gitignore | 开发容器配置、占位环境配置，排除真实凭证和本地数据 |
| README、docs | 更新真实状态、运行步骤、已验证与未验证边界 |

## 数据库约束

第一份迁移建立表、索引、外键与枚举。第二份迁移补充 PostgreSQL 检查约束及触发器：版本不可原地更新、无自依赖、非负用量和预算、记忆置信度范围、正式决策必须引用本项目已通过人工审批的记录。

这些数据库约束是后续服务的基础，不代表业务授权或审批流程已完成。跨项目请求鉴权、DAG 完整无环校验、审批版本失效和并发调度在各自阶段实施。

## 实际验证结果

| 检查 | 实际执行方式 | 结果 |
| --- | --- | --- |
| 依赖安装复现 | 在 .local/clean-install 隔离目录使用相同 manifest/lock/workspace 配置，`pnpm install --offline --frozen-lockfile` | 通过；使用已下载缓存 |
| Schema 校验与 Client 生成 | `prisma validate`、`prisma generate` | 通过 |
| 空库迁移 | `prisma migrate deploy` | 2 份迁移成功 |
| 迁移重复执行 | 隔离测试库内再次 `prisma migrate deploy` | 无待应用迁移 |
| 类型检查 | `next typegen`、`tsc --noEmit` | 通过 |
| 单元测试 | `vitest run --project unit` | 8/8 通过 |
| 数据库集成测试 | `node --import tsx scripts/integration-test.ts` | 12/12 通过；测试库自动删除 |
| 生产构建 | `pnpm build` | 编译、TypeScript 和静态生成全部通过 |
| Seed 与 Worker | `node --import tsx prisma/seed.ts`、`node --import tsx src/worker/index.ts --once` | 成功写入岗位与心跳，未执行 AI 任务 |
| 数据库重启 | 停止本项目实例、重新启动、只读查询 | 保留 6 个岗位与 2 条迁移记录 |
| HTTP 冒烟 | `node --import tsx scripts/smoke-test.ts` | 页面/样式 200，安全响应头存在，连接正常返回 ready，数据库故障返回 503，liveness 正常 |
| 开发入口 | `pnpm dev`，请求根页面 | HTTP 200；请求打开 Codex 预览，工具仅返回 queued，未确认视觉显示 |
| 凭证忽略 | `git check-ignore` 检查 .env、数据库配置和 generated client | 均被忽略 |

## 已修复问题

1. PostgreSQL Windows 二进制不能正确处理安装/数据路径中的中文：通过临时 ASCII junction 启动，数据库数据仍在 .local/postgres。关闭时只移除本次路径链接，不递归删除数据库目录。
2. 原生 pg_ctl 启动后 Node 缺少活动句柄会退出：增加可终止保活，Ctrl+C 执行正常关库逻辑。
3. pnpm 安装对构建脚本采取默认阻止策略：按包添加明确许可；隔离安装需保留 workspace 配置，不能使用忽略配置的参数。
4. Codex 沙箱阻止本机 TCP、junction 与 Turbopack 编译子进程通信：通过工具审批允许本次本机操作后完成验证。这是运行环境权限限制，未放宽产品访问控制。

## 验收边界与下一阶段

阶段 2 的本地启动、持久化、迁移、Seed、Worker 基础及测试验证通过。Docker 配置已提供，但因本机无可用 Docker 命令，尚未实机验证；未执行浏览器视觉/交互自动化或完整业务端到端测试。

阶段 3 将实现认证库集成、用户会话、项目访问控制、项目 CRUD、归档/删除确认及真实 Dashboard。阶段 4 才实现模型 Provider 与 Agent Runtime。当前不能作为上线版 SaaS 交付。
