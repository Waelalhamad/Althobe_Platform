-- ADR-029: a cost adjustment moves value and no piece; every other movement still moves a piece.
ALTER TABLE "inventory_movements" DROP CONSTRAINT "ck_inventory_movements_non_zero",
  ADD CONSTRAINT "ck_inventory_movements_non_zero" CHECK (("quantity" = 0) = ("type" = 'COST_ADJUSTMENT'));

ALTER TABLE "inventory_movements" DROP CONSTRAINT "ck_inventory_movements_sign",
  ADD CONSTRAINT "ck_inventory_movements_sign" CHECK (
    ("type" IN ('OPENING', 'PURCHASE', 'RETURN', 'TRANSFER_IN') AND "quantity" > 0)
    OR ("type" IN ('SALE', 'TRANSFER_OUT', 'DAMAGE', 'GIFT', 'SHIPPING_LOSS') AND "quantity" < 0)
    OR ("type" IN ('ADJUSTMENT', 'STOCKTAKE', 'RECEIPT_CORRECTION'))
    OR ("type" IN ('DAMAGE', 'GIFT') AND "reverses_id" IS NOT NULL)
    OR ("type" = 'COST_ADJUSTMENT' AND "value_base_amount" <> 0)
  );
