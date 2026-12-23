-- ADR-030: a supplier's bill brought to the cost put right later (BILL_RECOST), and a receipt moved
-- to the supplier it really came from (BILL_MOVED). receipt_id: the receipt such a row is about.
ALTER TABLE "party_entries" ADD COLUMN "receipt_id" UUID,
  ADD CONSTRAINT "party_entries_receipt_id_fkey" FOREIGN KEY ("receipt_id") REFERENCES "scan_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "idx_party_entries_receipt" ON "party_entries"("receipt_id");

ALTER TABLE "party_entries" DROP CONSTRAINT "ck_party_entries_kind",
  ADD CONSTRAINT "ck_party_entries_kind" CHECK ("kind" IN ('BILL', 'BILL_CORRECTION', 'BILL_RECOST', 'BILL_MOVED', 'PAYMENT', 'INVOICE', 'RECEIPT', 'POS_SALE', 'POS_REFUND')),
  ADD CONSTRAINT "ck_party_entries_receipt" CHECK (("receipt_id" IS NOT NULL) = ("kind" IN ('BILL_RECOST', 'BILL_MOVED')));
