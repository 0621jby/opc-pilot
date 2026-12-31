import type { Database } from "../src/lib/database";
import { agentCatalog } from "../src/modules/agents/catalog";

export async function seedCatalog(db: Database) {
  for (const definition of agentCatalog) {
    await db.agent.upsert({
      where: { id: definition.id },
      create: { ...definition, capabilities: [...definition.capabilities], allowedTools: [], enabled: false },
      update: {},
    });
  }
}

export async function seedDemo(db: Database) {
  await db.$transaction(async (tx) => {
    await tx.user.upsert({
      where: { id: "demo-owner" }, update: {},
      create: { id: "demo-owner", email: "demo@opc.invalid", name: "演示用户（不可登录）" },
    });
    await tx.workspace.upsert({
      where: { id: "demo-workspace" }, update: {},
      create: { id: "demo-workspace", name: "演示工作区", isDemo: true },
    });
    await tx.workspaceMember.upsert({
      where: { workspaceId_userId: { workspaceId: "demo-workspace", userId: "demo-owner" } }, update: {},
      create: { workspaceId: "demo-workspace", userId: "demo-owner", role: "owner" },
    });
    await tx.project.upsert({
      where: { id: "demo-project" }, update: {},
      create: { id: "demo-project", workspaceId: "demo-workspace", name: "示例：独立开发者反馈助手", goal: "演示数据结构；没有执行 AI 任务", isDemo: true },
    });
    await tx.projectMember.upsert({
      where: { projectId_userId: { projectId: "demo-project", userId: "demo-owner" } }, update: {},
      create: { projectId: "demo-project", workspaceId: "demo-workspace", userId: "demo-owner", role: "owner" },
    });
  });
}
