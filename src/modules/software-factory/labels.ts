import type { CodeTaskStatus } from "../../generated/prisma/client";

export const codeStatus: Record<CodeTaskStatus, string> = {
  queued: "等待领取", running: "正在编写代码", testing: "正在运行测试", stopping: "正在停止",
  paused: "已暂停", interrupted: "已中断", failed: "执行失败", recovery_required: "需要检查执行状态",
  review_ready: "等待审查", approved: "已批准", rejected: "已驳回",
};

const errors: Record<string, string> = {
  AUTHORIZATION_REVOKED: "项目或仓库授权已变化，请核对授权后重新创建任务。",
  SOURCE_CHANGED: "引用的开发计划、审批或项目约束已改动。请从当前开发计划创建任务。",
  FACTORY_DISABLED: "请检查本机设置和账号的代码执行授权。",
  REPOSITORY_UNAVAILABLE: "授权仓库当前不可用，请检查本机配置。",
  GIT_UNAVAILABLE: "本机 Git 不可用。",
  GIT_FAILED: "无法读取已选版本或保存改动，请检查 Git 仓库。",
  UNSAFE_REPOSITORY: "发现链接、凭证文件或不受支持的路径，执行已停止。",
  NO_CHANGES: "本次运行没有可保存的改动。可查看记录后重新尝试。",
  DIFF_UNSUPPORTED: "改动超出可审查大小，或包含二进制改动。请缩小任务范围。",
  TEST_ENTRY_MISSING: "这版代码找不到原先选定的测试文件。请在下一版恢复该文件，或用正确的测试文件重新授权仓库。",
  CANDIDATE_CHANGED: "候选版本或测试记录变化，无法使用本次测试结果。",
  CLI_VERSION_MISMATCH: "运行器与已配置或上次执行的 Codex 版本不一致。",
  CLI_AUTH_REQUIRED: "在本机运行 pnpm workbench:login 完成专用登录，然后回来恢复任务。",
  RUNNER_UNAVAILABLE: "本机未能启动已配置的 Windows 执行环境。",
  SCOPE_CHECK_FAILED: "本机未能通过文件、网络或凭证隔离检查。请检查运行器配置。",
  PROCESS_UNVERIFIED: "无法确认上次执行已经安全结束。此任务停止自动恢复，已有记录可继续查看。",
  SESSION_UNVERIFIED: "无法核对 Codex 会话或结束状态，请先查看运行记录。",
  CLI_FAILED: "Codex 执行失败。请检查专用登录状态、模型额度或本机连接后重试。",
  EXECUTION_TIMEOUT: "运行超过时限，已请求停止。可检查日志和已记录状态。",
  OUTPUT_LIMIT: "运行输出超过限额，进程已停止。",
};
export function codeProblem(code: string) { return errors[code] ?? "执行暂时中止。请查看最新日志和本机 Worker 状态。"; }
