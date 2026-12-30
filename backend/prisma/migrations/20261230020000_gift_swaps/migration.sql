-- ADR-043: a gifted piece swapped for another. What comes back is a GIFT movement too, the other
-- way, and carries the swap's id in transfer_id, as the two halves of a recode do.
ALTER TABLE "inventory_movements" DROP CONSTRAINT "ck_inventory_movements_sign",
  ADD CONSTRAINT "ck_inventory_movements_sign" CHECK (
    ("type" IN ('OPENING', 'PURCHASE', 'RETURN', 'TRANSFER_IN') AND "quantity" > 0)
    OR ("type" IN ('SALE', 'TRANSFER_OUT', 'DAMAGE', 'GIFT', 'SHIPPING_LOSS') AND "quantity" < 0)
    OR ("type" IN ('ADJUSTMENT', 'STOCKTAKE', 'RECEIPT_CORRECTION'))
    OR ("type" IN ('DAMAGE', 'GIFT') AND "reverses_id" IS NOT NULL)
    OR ("type" = 'GIFT' AND "transfer_id" IS NOT NULL)
    OR ("type" = 'COST_ADJUSTMENT' AND "value_base_amount" <> 0)
  );
