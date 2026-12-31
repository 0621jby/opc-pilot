# V1.0 回归基线

本轮执行于 2026-11-16（Asia/Shanghai）。测试使用 Windows、Node.js 24.21.0、pnpm 11.25.0、PostgreSQL 18 和已安装的 Google Chrome 157.0.8103.78。模型路径固定为 `AI_PROVIDER=mock`。真实 OpenAI 请求契约通过替身响应测试。

## Git 快照

验收开始时，HEAD 指向尚无提交的 `main`，无分支提交、标签、远程及已暂存文件。按验收前记录的 154 个路径逐一校验 SHA-256，验收后再次比对，并核对 Git 暂存对象和文件字节。

| 项目 | 记录 |
| --- | --- |
| 本地基线分支 | `codex/v1.0-baseline`。因原仓库无提交，在此创建首个提交。`main` 仍未落提交。 |
| 验收标签 | `v1.0.0-accepted`，指向 `bb0eb39144ba99ec56c2126c199b099d179b3a0d`。 |
| 开发分支 | `codex/v1.1-software-factory`，从验收标签创建。 |
| 文件清单校验 | 154/154 字节一致。清单 `v1-source-sha256.txt` 的 SHA-256 为 `407cecc4ab6d8e97166c654f351aca1d7295c0fc3222b49e1eab12ac7f5740f8`。 |
| 提交身份 | 原环境未配置 Git 作者。验收提交和标签使用单次命令的本地基线身份 `OPC Pilot Baseline`。 |
| 凭证与本地数据 | `.env`、本机数据库目录、生成物和原始日志由忽略规则排除。 |

## 实际测试结果

| 套件 | 原命令 | 结果 | 主要覆盖 |
| --- | --- | --- | --- |
| Vitest 单元 | `pnpm test --reporter=verbose` | 30/30，0 失败 | 三个文件。岗位与响应契约 7 项、配置 8 项、认证和输入边界 15 项。 |
| PostgreSQL 集成 | `pnpm test:integration` | 29/29，0 失败 | 数据库 12 项、执行 7 项、项目 10 项。覆盖完整流程、各版本审批、并发、租约恢复、模型失败、跨项目约束和预算。 |
| Playwright / Chrome | `pnpm test:e2e` | 5/5，0 失败 | 退出及会话失效、跨账号隔离、完整流程和 Markdown 导出、Standalone PDF、项目管理。 |
| **合计** | | **64/64，0 跳过** | 保留三个套件和各自的原断言。 |

集成和浏览器测试各自创建随机命名的本机数据库，应用四份迁移，第二次应用均报告无待执行迁移，测试结束后清理各自的临时库。浏览器测试使用生产 Standalone 构建包和真实 Worker。

| 附加验证 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过。生成 Prisma 客户端和 Next.js 路由类型后运行 `tsc --noEmit`。 |
| `pnpm build` | 通过。早期构建尝试在 Turbopack 启动 CSS 子进程时失败。清除本次命令继承的 `NODE_PATH` 后复跑原构建命令成功。完整失败与通过记录均保留。 |
| `pnpm test:smoke` | 通过。HTML、样式、安全响应头、存活和就绪，以及数据库不可用时的 503。 |
| `prisma migrate status`、`prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` | 对现有开发库只读执行，四份迁移已应用，Prisma 结构比对无差异。自定义约束和触发器另由集成测试验证。 |
| `pnpm test:backup` | 通过。独立 PostgreSQL 集群冷停机复制后恢复到另一实例，找回项目、工作流、成果版本和待审批状态。物理恢复针对同一数据库大版本。 |
| Git 静态检查 | V1 源码、脚本、测试和 Prisma 文件以允许 CRLF 的空白检查通过。初始快照的严格检查报告历史的四处文档文件尾空行和 `src/app/page.tsx` 的 CRLF。快照保留原字节，后续只对基线以上的增量执行静态检查。V1 当前无独立 lint 命令。 |

原始日志保存在工作区 `.local/v1.1-audit-20261116/`。`unit.log`、`integration.log`、`e2e.log` 记录三套测试，`migration-status.log`、`migration-diff.log`、`backup.log`、`build.log`、`smoke.log`、`typecheck.log` 保存辅助证据。`git-before.txt`、`git-after.txt`、`source-integrity.txt` 和 `test-input-sha256.txt` 可用于追溯。该目录为本机忽略目录，克隆工作区后可按下列入口重跑。

## V1.1 的基线保护

- 以验收标签为准保护 `tests/unit`、`tests/integration`、`tests/e2e`、Vitest 和 Playwright 现有配置及测试启动脚本。对三个套件核对有效用例名、参数化数量、非跳过和退出码。保护也覆盖测试助手、数据初始化及运行环境，防止通过替换运行目标削弱断言。
- 新增工厂测试使用 `tests/factory/` 和独立配置。默认按演示 Provider 验证 V1 及工厂能力，不需要 Codex 凭证。真实付费试验独立标记为 `live`，由显式入口触发。
- 实施阶段新增同一个 `pnpm verify` 入口，由它按依赖顺序运行既有命令、新增测试、类型检查、增量静态检查、生产构建、迁移验证。第一阶段只定义入口与门禁，当前可用命令如下。

```powershell
$env:AI_PROVIDER = 'mock'
pnpm test
pnpm typecheck
pnpm build
pnpm test:integration
pnpm test:e2e
pnpm test:smoke
pnpm test:backup
git diff --check v1.0.0-accepted
```

数据库启动及依赖环境见 [V1 本地启动](../../README.md)。V1.1 迁移的双路径和失败回滚验证见[实施计划](05-v1.1-implementation-plan.md)。
