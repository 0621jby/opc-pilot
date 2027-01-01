-- Validate the full transfer at commit, once every allocation exists. A single
-- row of a bank transfer must never be reversed in isolation, even if a future
-- writer bypasses the current domain command service.
CREATE FUNCTION ops_check_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  original_batch text;
  originals int;
  corrections int;
  days_booked int;
BEGIN
  IF NEW."reversalOf" IS NOT NULL THEN
    SELECT "batchId" INTO original_batch FROM ops_entries WHERE id = NEW."reversalOf";
    IF original_batch IS DISTINCT FROM NEW."batchId" THEN
      RAISE EXCEPTION 'Correction must retain the original transfer' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW."batchId" IS NULL THEN RETURN NULL; END IF;
  SELECT count(*) FILTER (WHERE "reversalOf" IS NULL),
         count(*) FILTER (WHERE "reversalOf" IS NOT NULL),
         count(DISTINCT "bookedOn")
    INTO originals, corrections, days_booked
    FROM ops_entries WHERE "ownerId" = NEW."ownerId" AND "dealId" = NEW."dealId"
      AND "batchId" = NEW."batchId";
  IF originals NOT BETWEEN 2 AND 12 OR corrections NOT IN (0, originals) OR days_booked <> 1 THEN
    RAISE EXCEPTION 'Transfer must balance as one booked group' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;

CREATE CONSTRAINT TRIGGER ops_transfer_integrity AFTER INSERT ON ops_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW."batchId" IS NOT NULL OR NEW."reversalOf" IS NOT NULL)
  EXECUTE FUNCTION ops_check_transfer();
