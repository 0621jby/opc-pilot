import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CodeTask } from "../../generated/prisma/client";
import type { Repository } from "./config";
import type { Workspace } from "./workspace";

export type ExecutionEvent = { kind: "stage" | "activity" | "message" | "warning"; message: string; sessionId?: string };
export type Outcome = {
  status: "completed" | "interrupted" | "failed" | "uncertain";
  engine?: string;
  error?: string;
};
export type TestReport = {
  tree: string;
  status: "passed" | "failed";
  profile: string;
  durationMs: number;
  exitCode: number | null;
  executed: number;
  passed: number;
  failed: number;
  output: string;
};
export type CodeContext = {
  task: CodeTask;
  repository: Repository;
  workspace: Workspace;
  sessionId?: string;
  signal: AbortSignal;
  emit: (event: ExecutionEvent) => Promise<void>;
};
export interface CodeExecutionProvider {
  execute(context: CodeContext): Promise<Outcome>;
  test(context: CodeContext, snapshot: string, tree: string): Promise<Outcome | TestReport>;
}

export const demoProvider: CodeExecutionProvider = {
  async execute({ task, workspace, signal, emit }) {
    await emit({ kind: "activity", message: "演示运行生成了任务记录。" });
    if (signal.aborted) return { status: "interrupted" };
    await writeFile(join(workspace.work, "opc-factory-demo.md"), [
      "# OPC Pilot 演示改动", "", "任务：" + task.title, "版本：" + task.attempt,
      "此文件用于演示候选、审批与补丁流程。", "",
    ].join("\n"));
    return { status: "completed", engine: "demo" };
  },
  async test({ signal }, _snapshot, tree) {
    if (signal.aborted) return { status: "interrupted" };
    return {
      status: "passed", tree, profile: "演示快照检查", durationMs: 0, exitCode: 0, executed: 1, passed: 1, failed: 0,
      output: "候选快照已通过演示检查。此模式没有调用 Codex，也未执行仓库代码。",
    };
  },
};
