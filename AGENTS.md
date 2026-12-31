<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## OPC Pilot 质量保障

- 以 `v1.0.0-accepted` 中原有的 64 项测试为永久回归基线，完整保留用例、覆盖范围和断言。
- 普通变更由开发者自主决定必要的验证并运行相关测试。重要模块完成后运行一次完整回归，包含原有 64 项和新增回归测试。
- 涉及代码执行、凭证、安全权限、重大数据库变更或自动部署时，针对实际变更做专项安全验证。已有有效验证且相关机制未变时，沿用原证据。
- 低风险实现细节自主决定。重大架构变更和高风险操作事先取得用户批准。发现实际问题时，在已授权范围内立即修复并验证。
- 按实际收益增补测试、文档和架构。每个里程碑简要记录已完成内容、测试结果、遗留问题和下一步。
