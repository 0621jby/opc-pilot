import type { Database } from "../../lib/database";
import { AppError } from "../../lib/errors";
import { getProject, readableProjects } from "../projects/service";

export async function listWorkflows(db: Database, userId: string, projectId: string) {
  await getProject(db, userId, projectId);
  return db.workflowRun.findMany({
    where: { projectId, project: readableProjects(userId) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 60,
    include: { tasks: { select: { status: true } } },
  });
}

export async function getWorkflow(db: Database, userId: string, projectId: string, workflowId: string) {
  const workflow = await db.workflowRun.findFirst({
    where: { id: workflowId, projectId, project: readableProjects(userId) },
    include: { tasks: {
      orderBy: [{ createdAt: "asc" }, { priority: "desc" }, { id: "asc" }],
      include: {
        agent: { select: { name: true } },
        dependencies: { select: { dependsOnId: true, dependsOn: { select: { title: true, status: true, inputsValid: true } } } },
        outputs: { orderBy: [{ revision: "desc" }, { type: "asc" }], select: { revision: true, type: true, artifactVersionId: true, version: {
          select: { artifactId: true, version: true, mode: true, summary: true, artifact: { select: { title: true } } },
        } } },
        approvals: { orderBy: { revision: "desc" }, select: {
          id: true, status: true, revision: true, feedback: true, lockVersion: true, decidedAt: true,
          decidedBy: { select: { name: true } },
          items: { select: { artifactVersionId: true, version: { select: { artifactId: true, version: true, artifact: { select: { title: true } } } } } },
        } },
        runs: { orderBy: [{ revision: "desc" }, { attempt: "desc" }], take: 20, select: {
          id: true, attempt: true, revision: true, provider: true, mode: true, startedAt: true, finishedAt: true, status: true, errorCode: true,
          prompt: { select: { version: true } },
          calls: { orderBy: { createdAt: "asc" }, select: {
            id: true, model: true, estimatedCostUsd: true, reservedUsd: true, inputTokens: true, outputTokens: true, status: true, errorCode: true, providerRequestId: true,
          } },
        } },
        inputs: { orderBy: { revision: "desc" }, take: 40, select: { revision: true, artifactVersionId: true, version: { select: { artifactId: true, version: true, artifact: { select: { title: true } } } } } },
      },
    } },
  });
  if (!workflow) throw new AppError(404, "NOT_FOUND", "找不到此工作流。");
  return workflow;
}

export async function listOpenTasks(db: Database, userId: string, approvalsOnly = false) {
  return db.task.findMany({
    where: { workflow: { project: readableProjects(userId) },
      ...(approvalsOnly ? { status: "waiting_approval", approvals: { some: { status: "pending" } } } : {}),
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 100,
    select: { id: true, title: true, status: true, priority: true, inputsValid: true, workflowId: true, projectId: true,
      workflow: { select: { title: true, mode: true, project: { select: { name: true } } } },
      agent: { select: { name: true } },
    },
  });
}
