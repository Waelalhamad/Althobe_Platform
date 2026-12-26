-- ADR-032: a sale given in place of pieces brought back points at the refund receipt it replaces.
-- pos_sales is append-only; a new nullable column touches no existing receipt.
ALTER TABLE "pos_sales" ADD COLUMN "exchange_of_id" UUID,
  ADD CONSTRAINT "pos_sales_exchange_of_id_fkey" FOREIGN KEY ("exchange_of_id") REFERENCES "pos_sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ck_pos_sales_exchange_of" CHECK ("exchange_of_id" IS NULL OR "kind" = 'SALE');
CREATE UNIQUE INDEX "uq_pos_sales_exchange_of_id" ON "pos_sales"("exchange_of_id");

-- ADR-032: why a drawer was closed far from what it should hold.
ALTER TABLE "pos_shifts" ADD COLUMN "close_note" TEXT;

-- ADR-032: «بدّل الكود» moves pieces from a wrong code to the right one, as a pair of adjustments.
ALTER TABLE "inventory_movements" DROP CONSTRAINT "ck_inventory_movements_reason_code",
  ADD CONSTRAINT "ck_inventory_movements_reason_code" CHECK (
    "reason_code" IS NULL
    OR "reason_code" IN ('COUNT_DIFFERENCE', 'DAMAGE', 'SAMPLE', 'INTERNAL_USE', 'GIFT', 'WRONG_CODE')
  );
