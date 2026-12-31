-- Additive only. No existing records, tests, approvals or project memories are changed.
CREATE TABLE "app_deliveries" (
  "projectId" TEXT PRIMARY KEY REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "state" TEXT NOT NULL DEFAULT 'planning', "revision" INTEGER NOT NULL DEFAULT 0,
  "idea" TEXT NOT NULL, "answers" TEXT NOT NULL DEFAULT '',
  "specification" JSONB NOT NULL DEFAULT '{}', "acceptance" JSONB NOT NULL DEFAULT '[]',
  "specificationHash" TEXT, "confirmedById" TEXT, "confirmedAt" TIMESTAMP(3),
  "planVersionId" TEXT UNIQUE, "codeTaskId" TEXT UNIQUE, "repositoryId" TEXT,
  "planner" TEXT NOT NULL DEFAULT 'codex-cli', "planningOwner" TEXT, "planningLease" TIMESTAMP(3),
  "errorCode" TEXT, "repairCount" INTEGER NOT NULL DEFAULT 0,
  "previewDesired" BOOLEAN NOT NULL DEFAULT false, "previewState" TEXT NOT NULL DEFAULT 'stopped',
  "previewUrl" TEXT, "previewTree" TEXT, "previewOwner" TEXT, "previewLease" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "app_deliveries_plan_fk" FOREIGN KEY ("planVersionId", "projectId") REFERENCES "artifact_versions"("id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "app_deliveries_code_fk" FOREIGN KEY ("codeTaskId", "projectId") REFERENCES "code_tasks"("id", "projectId") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "app_deliveries_confirmer_fk" FOREIGN KEY ("confirmedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "app_deliveries_state_planningLease_idx" ON "app_deliveries"("state", "planningLease");

CREATE FUNCTION protect_confirmed_app_specification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."confirmedAt" IS NOT NULL AND (
    NEW."specification" IS DISTINCT FROM OLD."specification" OR
    NEW."acceptance" IS DISTINCT FROM OLD."acceptance" OR
    NEW."specificationHash" IS DISTINCT FROM OLD."specificationHash" OR
    NEW."confirmedAt" IS DISTINCT FROM OLD."confirmedAt" OR
    NEW."confirmedById" IS DISTINCT FROM OLD."confirmedById" OR
    NEW."planVersionId" IS DISTINCT FROM OLD."planVersionId"
  ) THEN RAISE EXCEPTION 'Confirmed app specification and independent acceptance are immutable'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER confirmed_app_specification_guard BEFORE UPDATE ON "app_deliveries"
FOR EACH ROW EXECUTE FUNCTION protect_confirmed_app_specification();
