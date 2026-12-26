-- ADR-034: why a shift was opened with other money than the last count.
ALTER TABLE "pos_shifts" ADD COLUMN "opening_note" TEXT;

-- ADR-034: a count or an opening put right afterwards, one row per currency: who, when, why, and the
-- entry that put the books right. A record: it never changes.
CREATE TABLE "pos_shift_corrections" (
  "id"               UUID           NOT NULL,
  "shift_id"         UUID           NOT NULL,
  "kind"             TEXT           NOT NULL,
  "currency"         CHAR(3)        NOT NULL,
  "before_amount"    BIGINT         NOT NULL,
  "after_amount"     BIGINT         NOT NULL,
  "reason"           TEXT           NOT NULL,
  "journal_entry_id" UUID,
  "created_by"       UUID           NOT NULL,
  "created_at"       TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "pos_shift_corrections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ck_pos_shift_corrections_kind" CHECK ("kind" IN ('COUNT', 'OPENING')),
  CONSTRAINT "ck_pos_shift_corrections_currency" CHECK ("currency" IN ('SYP', 'USD', 'TRY')),
  CONSTRAINT "ck_pos_shift_corrections_amounts" CHECK ("before_amount" >= 0 AND "after_amount" >= 0 AND "before_amount" <> "after_amount"),
  CONSTRAINT "ck_pos_shift_corrections_entry" CHECK (("kind" = 'COUNT') = ("journal_entry_id" IS NOT NULL))
);
CREATE INDEX "idx_pos_shift_corrections_shift" ON "pos_shift_corrections"("shift_id", "created_at");
ALTER TABLE "pos_shift_corrections"
  ADD CONSTRAINT "pos_shift_corrections_shift_id_fkey" FOREIGN KEY ("shift_id") REFERENCES "pos_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "pos_shift_corrections_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "pos_shift_corrections_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TRIGGER "trg_pos_shift_corrections_append_only"
  BEFORE UPDATE OR DELETE ON "pos_shift_corrections"
  FOR EACH ROW EXECUTE FUNCTION "reject_mutation"();

-- ADR-034: a piece in the cashier's hand that the system does not have, for the stock team to enter.
CREATE TABLE "missing_pieces" (
  "id"          UUID           NOT NULL,
  "location_id" UUID           NOT NULL,
  "description" TEXT           NOT NULL,
  "barcode"     TEXT,
  "created_by"  UUID           NOT NULL,
  "created_at"  TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "answer"      TEXT,
  "answered_by" UUID,
  "answered_at" TIMESTAMPTZ(3),
  CONSTRAINT "missing_pieces_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ck_missing_pieces_answered" CHECK (
    ("answered_at" IS NULL) = ("answered_by" IS NULL) AND ("answered_at" IS NULL) = ("answer" IS NULL)
  )
);
CREATE INDEX "idx_missing_pieces_location" ON "missing_pieces"("location_id", "answered_at");
ALTER TABLE "missing_pieces"
  ADD CONSTRAINT "missing_pieces_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "missing_pieces_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "missing_pieces_answered_by_fkey" FOREIGN KEY ("answered_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
