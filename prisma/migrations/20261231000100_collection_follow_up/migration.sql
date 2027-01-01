-- Reminders never change the contractual due date or count as receipts.
-- Existing deals and immutable ledger rows require no backfill.
ALTER TABLE "ops_installments"
  ADD COLUMN "followUpOn" DATE,
  ADD COLUMN "contactedAt" TIMESTAMP(3);

-- Allocations are separate ledger rows that share the same bank transaction.
-- A correction appends one opposite entry to each original allocation.
ALTER TABLE "ops_entries" ADD COLUMN "batchId" TEXT;
ALTER TABLE "ops_entries" ADD CONSTRAINT "ops_batch_receipt_only"
  CHECK ("batchId" IS NULL OR (flow = 'receipt' AND length("batchId") = 36));
CREATE UNIQUE INDEX "ops_batch_single_allocation"
  ON "ops_entries" ("ownerId", "dealId", "batchId", "installmentId", ("reversalOf" IS NOT NULL))
  WHERE "batchId" IS NOT NULL;
