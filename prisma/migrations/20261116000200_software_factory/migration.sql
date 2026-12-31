-- CreateEnum
CREATE TYPE "CodeMode" AS ENUM ('demo', 'codex');

-- CreateEnum
CREATE TYPE "CodeTaskStatus" AS ENUM ('queued', 'running', 'testing', 'stopping', 'paused', 'interrupted', 'failed', 'recovery_required', 'review_ready', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "CodePhase" AS ENUM ('code', 'tests');

-- CreateEnum
CREATE TYPE "CodeRunStatus" AS ENUM ('active', 'completed', 'failed', 'interrupted', 'uncertain');

-- CreateTable
CREATE TABLE "code_tasks" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "planVersionId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "requestKey" TEXT NOT NULL,
    "repositoryId" TEXT NOT NULL,
    "repositoryName" TEXT NOT NULL,
    "bindingHash" TEXT NOT NULL,
    "baseCommit" TEXT NOT NULL,
    "baseTree" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "instruction" TEXT NOT NULL,
    "context" JSONB NOT NULL,
    "mode" "CodeMode" NOT NULL,
    "status" "CodeTaskStatus" NOT NULL DEFAULT 'queued',
    "stopAs" "CodeTaskStatus",
    "phase" "CodePhase" NOT NULL DEFAULT 'code',
    "feedback" TEXT,
    "errorCode" TEXT,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "candidateVersion" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "code_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "code_runs" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "phase" "CodePhase" NOT NULL,
    "status" "CodeRunStatus" NOT NULL DEFAULT 'active',
    "workerId" TEXT NOT NULL,
    "leaseUntil" TIMESTAMP(3) NOT NULL,
    "sessionId" TEXT,
    "engine" TEXT,
    "errorCode" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "code_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "code_run_events" (
    "runId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "code_run_events_pkey" PRIMARY KEY ("taskId","sequence")
);

-- CreateTable
CREATE TABLE "code_candidates" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "tree" TEXT NOT NULL,
    "patch" TEXT NOT NULL,
    "patchHash" TEXT NOT NULL,
    "files" JSONB NOT NULL,
    "testReport" JSONB,
    "testHash" TEXT,
    "decision" "ApprovalStatus" NOT NULL DEFAULT 'pending',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "feedback" TEXT,
    "supersededAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "code_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "code_tasks_projectId_createdAt_idx" ON "code_tasks"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "code_tasks_status_createdAt_idx" ON "code_tasks"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "code_tasks_id_projectId_key" ON "code_tasks"("id", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "code_tasks_projectId_requestKey_key" ON "code_tasks"("projectId", "requestKey");

-- CreateIndex
CREATE INDEX "code_runs_status_leaseUntil_idx" ON "code_runs"("status", "leaseUntil");

-- CreateIndex
CREATE UNIQUE INDEX "code_runs_id_taskId_projectId_key" ON "code_runs"("id", "taskId", "projectId");

-- CreateIndex
CREATE UNIQUE INDEX "code_runs_taskId_attempt_key" ON "code_runs"("taskId", "attempt");

-- CreateIndex
CREATE INDEX "code_run_events_runId_idx" ON "code_run_events"("runId");

-- CreateIndex
CREATE INDEX "code_candidates_projectId_taskId_idx" ON "code_candidates"("projectId", "taskId");

-- CreateIndex
CREATE UNIQUE INDEX "code_candidates_taskId_version_key" ON "code_candidates"("taskId", "version");

-- AddForeignKey
ALTER TABLE "code_tasks" ADD CONSTRAINT "code_tasks_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_tasks" ADD CONSTRAINT "code_tasks_planVersionId_projectId_fkey" FOREIGN KEY ("planVersionId", "projectId") REFERENCES "artifact_versions"("id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_tasks" ADD CONSTRAINT "code_tasks_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_runs" ADD CONSTRAINT "code_runs_taskId_projectId_fkey" FOREIGN KEY ("taskId", "projectId") REFERENCES "code_tasks"("id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_run_events" ADD CONSTRAINT "code_run_events_runId_taskId_projectId_fkey" FOREIGN KEY ("runId", "taskId", "projectId") REFERENCES "code_runs"("id", "taskId", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_candidates" ADD CONSTRAINT "code_candidates_taskId_projectId_fkey" FOREIGN KEY ("taskId", "projectId") REFERENCES "code_tasks"("id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_candidates" ADD CONSTRAINT "code_candidates_runId_taskId_projectId_fkey" FOREIGN KEY ("runId", "taskId", "projectId") REFERENCES "code_runs"("id", "taskId", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "code_candidates" ADD CONSTRAINT "code_candidates_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Guard the single execution slot and version-bound approval independently of the API.
CREATE UNIQUE INDEX "code_runs_one_active" ON "code_runs" ("status") WHERE "status" = 'active';
ALTER TABLE "code_tasks" ADD CONSTRAINT "code_task_state" CHECK (
  "revision" >= 0 AND "attempt" >= 0 AND "candidateVersion" >= 0
  AND (("status" = 'stopping' AND "stopAs" IN ('paused', 'interrupted') AND "stopAs" IS NOT NULL)
    OR ("status" <> 'stopping' AND "stopAs" IS NULL))
);
ALTER TABLE "code_candidates" ADD CONSTRAINT "code_candidate_proof" CHECK (
  "version" > 0 AND ("testHash" IS NULL) = ("testReport" IS NULL)
  AND ("testReport" IS NULL OR "testReport"->>'tree' IS NOT DISTINCT FROM "tree")
  AND ("decision" <> 'approved' OR
    ("decidedAt" IS NOT NULL AND "decidedById" IS NOT NULL AND "testHash" IS NOT NULL
      AND "testReport"->>'status' IS NOT DISTINCT FROM 'passed'))
);

CREATE FUNCTION protect_code_candidate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW."id", NEW."taskId", NEW."projectId", NEW."runId", NEW."version", NEW."tree", NEW."patch", NEW."patchHash", NEW."files", NEW."createdAt")
      IS DISTINCT FROM
     (OLD."id", OLD."taskId", OLD."projectId", OLD."runId", OLD."version", OLD."tree", OLD."patch", OLD."patchHash", OLD."files", OLD."createdAt")
    OR (OLD."testReport" IS NOT NULL AND
      (NEW."testReport", NEW."testHash") IS DISTINCT FROM (OLD."testReport", OLD."testHash"))
    OR (OLD."decision" <> 'pending' AND
      (NEW."decision", NEW."decidedById", NEW."decidedAt", NEW."feedback")
        IS DISTINCT FROM (OLD."decision", OLD."decidedById", OLD."decidedAt", OLD."feedback"))
    OR (OLD."supersededAt" IS NOT NULL AND NEW."supersededAt" IS DISTINCT FROM OLD."supersededAt")
  THEN
    RAISE EXCEPTION 'Code candidate evidence is immutable';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "immutable_code_candidate" BEFORE UPDATE ON "code_candidates"
FOR EACH ROW EXECUTE FUNCTION protect_code_candidate();
