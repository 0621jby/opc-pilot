ALTER TYPE "ArtifactType" ADD VALUE 'workflow_plan';
ALTER TABLE "workflow_runs"
  ADD COLUMN "requestKey" TEXT,
  ADD COLUMN "provider" TEXT NOT NULL DEFAULT 'mock',
  ADD COLUMN "model" TEXT NOT NULL DEFAULT 'opc-demo-v1',
  ADD COLUMN "config" JSONB NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX "workflow_runs_projectId_requestKey_key" ON "workflow_runs"("projectId", "requestKey");
ALTER TABLE "tasks" ADD COLUMN "key" TEXT, ADD COLUMN "promptVersionId" TEXT, ADD COLUMN "feedback" TEXT, ADD COLUMN "errorCode" TEXT;
CREATE UNIQUE INDEX "tasks_workflowId_key_key" ON "tasks"("workflowId", "key");
ALTER TABLE "model_calls" ADD COLUMN "reservedUsd" DECIMAL(12,6);
ALTER TABLE "project_memory" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1, ADD COLUMN "mode" "ExecutionMode";
UPDATE "project_memory" m SET "mode" = w."mode"
FROM "approvals" a JOIN "tasks" t ON t."id" = a."taskId" JOIN "workflow_runs" w ON w."id" = t."workflowId"
WHERE m."approvalId" = a."id" AND m."type" = 'approved_decision';
ALTER TABLE "knowledge_documents" ADD COLUMN "digest" TEXT;
CREATE UNIQUE INDEX "knowledge_documents_projectId_digest_key" ON "knowledge_documents"("projectId", "digest");
ALTER TABLE "worker_heartbeats" ADD COLUMN "provider" TEXT;

CREATE TABLE "task_outputs" (
  "taskId" TEXT NOT NULL, "projectId" TEXT NOT NULL, "revision" INTEGER NOT NULL CHECK ("revision" > 0),
  "type" "ArtifactType" NOT NULL, "artifactVersionId" TEXT NOT NULL,
  PRIMARY KEY ("taskId", "revision", "type"),
  FOREIGN KEY ("taskId", "projectId") REFERENCES "tasks"("id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("artifactVersionId", "projectId") REFERENCES "artifact_versions"("id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "task_outputs_artifactVersionId_idx" ON "task_outputs"("artifactVersionId");
CREATE TABLE "task_memory_inputs" (
  "taskId" TEXT NOT NULL, "projectId" TEXT NOT NULL, "revision" INTEGER NOT NULL CHECK ("revision" > 0),
  "memoryId" TEXT NOT NULL, "memoryVersion" INTEGER NOT NULL CHECK ("memoryVersion" > 0),
  PRIMARY KEY ("taskId", "revision", "memoryId"),
  FOREIGN KEY ("taskId", "projectId") REFERENCES "tasks"("id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY ("memoryId", "projectId") REFERENCES "project_memory"("id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "task_memory_inputs_memoryId_idx" ON "task_memory_inputs"("memoryId");
CREATE INDEX "tasks_expired_lease_idx" ON "tasks"("leaseExpiresAt") WHERE "status" = 'running';
