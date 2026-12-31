ALTER TABLE "projects" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "projects" ADD COLUMN "deletedAt" TIMESTAMP(3);
ALTER TABLE "projects" ADD CONSTRAINT "positive_project_version" CHECK ("version" > 0);
CREATE TABLE "rate_limit_buckets" (
  "key" TEXT PRIMARY KEY,
  "count" INTEGER NOT NULL CHECK ("count" > 0),
  "resetAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "rate_limit_buckets_resetAt_idx" ON "rate_limit_buckets"("resetAt");
