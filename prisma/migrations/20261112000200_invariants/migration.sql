-- Cross-project foreign keys live in the generated initial migration.
-- PostgreSQL constraints supplement invariants Prisma cannot express.
ALTER TABLE "task_dependencies" ADD CONSTRAINT "no_self_dependency" CHECK ("taskId" <> "dependsOnId");
ALTER TABLE "tasks" ADD CONSTRAINT "valid_task_counters" CHECK ("revision" > 0 AND "maxAttempts" > 0 AND "fencingToken" >= 0);
ALTER TABLE "workflow_runs" ADD CONSTRAINT "valid_workflow_limits" CHECK ("maxConcurrency" > 0 AND "reservedUsd" >= 0 AND "spentUsd" >= 0 AND ("budgetUsd" IS NULL OR "budgetUsd" >= 0));
ALTER TABLE "agent_runs" ADD CONSTRAINT "valid_run_attempt" CHECK ("revision" > 0 AND "attempt" > 0);
ALTER TABLE "artifact_versions" ADD CONSTRAINT "positive_artifact_version" CHECK ("version" > 0);
ALTER TABLE "artifact_versions" ADD CONSTRAINT "single_artifact_author" CHECK (("agentRunId" IS NOT NULL)::int + ("editedById" IS NOT NULL)::int = 1);
ALTER TABLE "project_memory" ADD CONSTRAINT "memory_confidence_range" CHECK ("confidence" IS NULL OR ("confidence" >= 0 AND "confidence" <= 1));
ALTER TABLE "model_calls" ADD CONSTRAINT "nonnegative_model_usage" CHECK (("inputTokens" IS NULL OR "inputTokens" >= 0) AND ("outputTokens" IS NULL OR "outputTokens" >= 0) AND ("estimatedCostUsd" IS NULL OR "estimatedCostUsd" >= 0));
ALTER TABLE "approvals" ADD CONSTRAINT "human_decision_fields" CHECK ("status" NOT IN ('approved', 'rejected') OR ("decidedById" IS NOT NULL AND "decidedAt" IS NOT NULL));
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "nonnegative_file_size" CHECK ("byteSize" >= 0);

CREATE FUNCTION reject_version_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Version rows are immutable; create a new version instead';
END;
$$;
CREATE TRIGGER artifact_version_immutable BEFORE UPDATE ON "artifact_versions"
FOR EACH ROW EXECUTE FUNCTION reject_version_update();
CREATE TRIGGER prompt_version_immutable BEFORE UPDATE ON "agent_prompt_versions"
FOR EACH ROW EXECUTE FUNCTION reject_version_update();
CREATE TRIGGER memory_revision_immutable BEFORE UPDATE ON "memory_revisions"
FOR EACH ROW EXECUTE FUNCTION reject_version_update();

CREATE FUNCTION require_approved_decision() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."type" = 'approved_decision' THEN
    PERFORM 1 FROM "approvals"
      WHERE "id" = NEW."approvalId" AND "projectId" = NEW."projectId"
        AND "status" = 'approved' AND "decidedById" IS NOT NULL
      FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Approved decision requires an approved human review in the same project';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER approved_decision_guard BEFORE INSERT OR UPDATE ON "project_memory"
FOR EACH ROW EXECUTE FUNCTION require_approved_decision();
