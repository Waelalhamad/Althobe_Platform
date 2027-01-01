-- ADR-048: what the shop takes dollars at from a customer (شراء); `rate` is what it prices and gives
-- them at (بيع). Null: the same.
ALTER TABLE "shop_rate" ADD COLUMN "buy_rate" DECIMAL(18,6),
  ADD CONSTRAINT "ck_shop_rate_buy" CHECK ("buy_rate" IS NULL OR ("buy_rate" > 0 AND "buy_rate" <= "rate"));
