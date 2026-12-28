-- ADR-040: statements of account to send. paid_on: when money really changed hands, for a payment
-- written later (null: the day it was written). PAYMENT_UNDO / RECEIPT_UNDO: one written by mistake.
ALTER TABLE "party_entries" ADD COLUMN "paid_on" DATE,
  DROP CONSTRAINT "ck_party_entries_kind",
  ADD CONSTRAINT "ck_party_entries_kind" CHECK ("kind" IN ('BILL', 'BILL_CORRECTION', 'BILL_RECOST', 'BILL_MOVED', 'PAYMENT', 'PAYMENT_UNDO', 'INVOICE', 'RECEIPT', 'RECEIPT_UNDO', 'POS_SALE', 'POS_REFUND')),
  ADD CONSTRAINT "ck_party_entries_paid_on" CHECK ("paid_on" IS NULL OR "kind" IN ('PAYMENT', 'RECEIPT'));

-- «تمت المطابقة»: the balance both sides agreed on, up to and including a day.
CREATE TABLE "party_confirmations" (
  "id" UUID NOT NULL,
  "party_id" UUID NOT NULL,
  "through" DATE NOT NULL,
  "balance" BIGINT NOT NULL,
  "note" TEXT,
  "created_by" UUID NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "party_confirmations_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "party_confirmations_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "party_confirmations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "idx_party_confirmations_party" ON "party_confirmations"("party_id", "created_at");
CREATE TRIGGER "trg_party_confirmations_append_only"
  BEFORE UPDATE OR DELETE ON "party_confirmations"
  FOR EACH ROW EXECUTE FUNCTION "reject_mutation"();
