-- ADR-041: a sale that never was. VOID undoes a whole sale, payment for payment: not a refund, for no
-- customer brought anything back. replaces_id: the right sale, made in the same step as cancelling
-- the wrong one. POS_SALE_UNDO: the same on the customer's account.
ALTER TABLE "pos_sales" DROP CONSTRAINT "ck_pos_sales_kind",
  DROP CONSTRAINT "ck_pos_sales_refund_of",
  ADD CONSTRAINT "ck_pos_sales_kind" CHECK ("kind" IN ('SALE', 'REFUND', 'VOID')),
  ADD CONSTRAINT "ck_pos_sales_refund_of" CHECK (("kind" IN ('REFUND', 'VOID')) = ("refund_of_id" IS NOT NULL)),
  ADD COLUMN "replaces_id" UUID,
  ADD CONSTRAINT "ck_pos_sales_replaces" CHECK ("replaces_id" IS NULL OR "kind" = 'SALE'),
  ADD CONSTRAINT "pos_sales_replaces_id_fkey" FOREIGN KEY ("replaces_id") REFERENCES "pos_sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "uq_pos_sales_replaces_id" ON "pos_sales"("replaces_id");
-- Once, whatever two tills do at the same moment.
CREATE UNIQUE INDEX "uq_pos_sales_void_of" ON "pos_sales"("refund_of_id") WHERE "kind" = 'VOID';

ALTER TABLE "party_entries" DROP CONSTRAINT "ck_party_entries_kind",
  ADD CONSTRAINT "ck_party_entries_kind" CHECK ("kind" IN ('BILL', 'BILL_CORRECTION', 'BILL_RECOST', 'BILL_MOVED', 'PAYMENT', 'PAYMENT_UNDO', 'INVOICE', 'RECEIPT', 'RECEIPT_UNDO', 'POS_SALE', 'POS_SALE_UNDO', 'POS_REFUND'));
