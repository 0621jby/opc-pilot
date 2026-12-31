-- CreateEnum
CREATE TYPE "OpsStage" AS ENUM ('lead', 'quoted', 'active', 'review', 'accepted', 'lost');

-- CreateEnum
CREATE TYPE "OpsFlow" AS ENUM ('receipt', 'cost');

-- CreateTable
CREATE TABLE "ops_clients" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "contact" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "notes" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_deals" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "projectId" TEXT,
    "title" TEXT NOT NULL,
    "brief" TEXT NOT NULL,
    "stage" "OpsStage" NOT NULL,
    "amount" INTEGER NOT NULL,
    "nextOn" DATE,
    "signedOn" DATE,
    "deliverOn" DATE,
    "acceptedOn" DATE,
    "version" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_deals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_quotes" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "seller" TEXT NOT NULL,
    "customer" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "terms" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "validUntil" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_quotes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_milestones" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "dueOn" DATE NOT NULL,
    "doneAt" TIMESTAMP(3),
    "position" INTEGER NOT NULL,

    CONSTRAINT "ops_milestones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_installments" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "dueOn" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "ops_installments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_entries" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "dealId" TEXT NOT NULL,
    "installmentId" TEXT,
    "flow" "OpsFlow" NOT NULL,
    "amount" INTEGER NOT NULL,
    "bookedOn" DATE NOT NULL,
    "note" TEXT NOT NULL,
    "reversalOf" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ops_events" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "dealId" TEXT,
    "version" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "note" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ops_clients_ownerId_updatedAt_idx" ON "ops_clients"("ownerId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ops_clients_ownerId_nameKey_key" ON "ops_clients"("ownerId", "nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "ops_clients_id_ownerId_key" ON "ops_clients"("id", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_deals_projectId_key" ON "ops_deals"("projectId");

-- CreateIndex
CREATE INDEX "ops_deals_ownerId_stage_nextOn_idx" ON "ops_deals"("ownerId", "stage", "nextOn");

-- CreateIndex
CREATE INDEX "ops_deals_ownerId_clientId_updatedAt_idx" ON "ops_deals"("ownerId", "clientId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ops_deals_id_ownerId_key" ON "ops_deals"("id", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_quotes_dealId_revision_key" ON "ops_quotes"("dealId", "revision");

-- CreateIndex
CREATE INDEX "ops_milestones_ownerId_dueOn_idx" ON "ops_milestones"("ownerId", "dueOn");

-- CreateIndex
CREATE UNIQUE INDEX "ops_milestones_dealId_position_key" ON "ops_milestones"("dealId", "position");

-- CreateIndex
CREATE INDEX "ops_installments_ownerId_dueOn_idx" ON "ops_installments"("ownerId", "dueOn");

-- CreateIndex
CREATE UNIQUE INDEX "ops_installments_id_dealId_ownerId_key" ON "ops_installments"("id", "dealId", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_installments_dealId_position_key" ON "ops_installments"("dealId", "position");

-- CreateIndex
CREATE INDEX "ops_entries_ownerId_bookedOn_idx" ON "ops_entries"("ownerId", "bookedOn");

-- CreateIndex
CREATE INDEX "ops_entries_dealId_installmentId_idx" ON "ops_entries"("dealId", "installmentId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_entries_id_dealId_ownerId_key" ON "ops_entries"("id", "dealId", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "ops_entries_reversalOf_dealId_ownerId_key" ON "ops_entries"("reversalOf", "dealId", "ownerId");

-- CreateIndex
CREATE INDEX "ops_events_ownerId_createdAt_idx" ON "ops_events"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "ops_events_ownerId_dealId_createdAt_idx" ON "ops_events"("ownerId", "dealId", "createdAt");

-- CreateIndex
CREATE INDEX "ops_events_ownerId_clientId_createdAt_idx" ON "ops_events"("ownerId", "clientId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ops_events_ownerId_requestId_key" ON "ops_events"("ownerId", "requestId");

-- AddForeignKey
ALTER TABLE "ops_clients" ADD CONSTRAINT "ops_clients_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_deals" ADD CONSTRAINT "ops_deals_clientId_ownerId_fkey" FOREIGN KEY ("clientId", "ownerId") REFERENCES "ops_clients"("id", "ownerId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_deals" ADD CONSTRAINT "ops_deals_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_quotes" ADD CONSTRAINT "ops_quotes_dealId_ownerId_fkey" FOREIGN KEY ("dealId", "ownerId") REFERENCES "ops_deals"("id", "ownerId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_milestones" ADD CONSTRAINT "ops_milestones_dealId_ownerId_fkey" FOREIGN KEY ("dealId", "ownerId") REFERENCES "ops_deals"("id", "ownerId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_installments" ADD CONSTRAINT "ops_installments_dealId_ownerId_fkey" FOREIGN KEY ("dealId", "ownerId") REFERENCES "ops_deals"("id", "ownerId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_entries" ADD CONSTRAINT "ops_entries_dealId_ownerId_fkey" FOREIGN KEY ("dealId", "ownerId") REFERENCES "ops_deals"("id", "ownerId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_entries" ADD CONSTRAINT "ops_entries_installmentId_dealId_ownerId_fkey" FOREIGN KEY ("installmentId", "dealId", "ownerId") REFERENCES "ops_installments"("id", "dealId", "ownerId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ops_entries" ADD CONSTRAINT "ops_entries_reversalOf_dealId_ownerId_fkey" FOREIGN KEY ("reversalOf", "dealId", "ownerId") REFERENCES "ops_entries"("id", "dealId", "ownerId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ops_events" ADD CONSTRAINT "ops_events_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Monetary columns are integer fen. Business days do not use timestamps.
ALTER TABLE ops_clients ADD CHECK (version > 0 AND length(trim(name)) > 0);
ALTER TABLE ops_deals ADD CHECK (
  version > 0 AND amount >= 0 AND
  (stage IN ('active', 'review', 'accepted')) = ("signedOn" IS NOT NULL) AND
  (stage = 'accepted') = ("acceptedOn" IS NOT NULL) AND
  (stage IN ('lead', 'quoted', 'review')) = ("nextOn" IS NOT NULL) AND
  ("signedOn" IS NULL OR ("deliverOn" IS NOT NULL AND "deliverOn" >= "signedOn" AND amount > 0)) AND
  ("acceptedOn" IS NULL OR "acceptedOn" >= "signedOn")
);
ALTER TABLE ops_quotes ADD CHECK (amount > 0 AND revision > 0 AND jsonb_typeof(lines) = 'array' AND jsonb_array_length(lines) BETWEEN 1 AND 24);
ALTER TABLE ops_installments ADD CHECK (amount > 0 AND position >= 0);
ALTER TABLE ops_milestones ADD CHECK (position >= 0);
ALTER TABLE ops_entries ADD CHECK (
  ((amount > 0 AND "reversalOf" IS NULL) OR (amount < 0 AND "reversalOf" IS NOT NULL))
  AND (flow = 'receipt') = ("installmentId" IS NOT NULL)
);

CREATE FUNCTION ops_no_rewrite() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Historical operations records are append-only' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER ops_keep_entries BEFORE UPDATE OR DELETE ON ops_entries FOR EACH ROW EXECUTE FUNCTION ops_no_rewrite();
CREATE TRIGGER ops_keep_history BEFORE UPDATE OR DELETE ON ops_events FOR EACH ROW EXECUTE FUNCTION ops_no_rewrite();
CREATE TRIGGER ops_keep_quotes BEFORE UPDATE OR DELETE ON ops_quotes FOR EACH ROW EXECUTE FUNCTION ops_no_rewrite();

-- A reversal has to cancel exactly one positive entry on its original date.
-- The unique constraint prevents two corrections from referencing the same row.
CREATE FUNCTION ops_guard_entry() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  cap integer;
  total bigint;
BEGIN
  IF NEW."reversalOf" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM ops_entries e
    WHERE e.id = NEW."reversalOf" AND e.amount = -NEW.amount
      AND e.flow = NEW.flow AND e."bookedOn" = NEW."bookedOn"
      AND e."installmentId" IS NOT DISTINCT FROM NEW."installmentId"
      AND e."dealId" = NEW."dealId" AND e."ownerId" = NEW."ownerId"
      AND e."reversalOf" IS NULL
  ) THEN
    RAISE EXCEPTION 'Invalid reversal' USING ERRCODE = '23514';
  END IF;
  IF NEW.flow = 'receipt' THEN
    SELECT amount INTO cap FROM ops_installments WHERE id = NEW."installmentId"
      AND "dealId" = NEW."dealId" AND "ownerId" = NEW."ownerId" FOR UPDATE;
    SELECT coalesce(sum(amount),0) INTO total FROM ops_entries
      WHERE "dealId" = NEW."dealId" AND "installmentId" = NEW."installmentId";
    IF cap IS NULL OR total + NEW.amount NOT BETWEEN 0 AND cap THEN
      RAISE EXCEPTION 'Receipt exceeds agreed amount' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER ops_check_entry BEFORE INSERT ON ops_entries FOR EACH ROW EXECUTE FUNCTION ops_guard_entry();

CREATE FUNCTION ops_balance_plan() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target text;
  agreed integer;
BEGIN
  IF TG_TABLE_NAME = 'ops_deals' THEN target := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN target := OLD."dealId";
  ELSE target := NEW."dealId";
  END IF;
  SELECT CASE WHEN "signedOn" IS NULL THEN 0 ELSE amount END INTO agreed FROM ops_deals WHERE id = target;
  IF agreed <> (SELECT coalesce(sum(amount),0) FROM ops_installments WHERE "dealId" = target) THEN
    RAISE EXCEPTION 'Installments must cover the agreed amount' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER ops_check_agreement AFTER INSERT OR UPDATE ON ops_deals
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ops_balance_plan();
CREATE CONSTRAINT TRIGGER ops_check_plan AFTER INSERT OR UPDATE OR DELETE ON ops_installments
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ops_balance_plan();
