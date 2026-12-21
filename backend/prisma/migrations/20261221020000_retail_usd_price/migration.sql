-- ADR-027: the retail price is set in dollars; the store charges it in pounds at the owner's rate,
-- rounded up to 100 ل.س. A pound price typed by hand stays, and wins over the converted one.
ALTER TYPE "price_list" ADD VALUE IF NOT EXISTS 'RETAIL_USD';

-- The new value cannot be used as an enum literal before this transaction commits: compare text.
ALTER TABLE "product_prices" DROP CONSTRAINT "ck_product_prices_list_currency";
ALTER TABLE "product_prices" ADD CONSTRAINT "ck_product_prices_list_currency" CHECK (
  ("list"::text = 'RETAIL_SYP' AND "currency" = 'SYP')
  OR ("list"::text = 'RETAIL_LYD' AND "currency" = 'LYD')
  OR ("list"::text = 'RETAIL_USD' AND "currency" = 'USD')
  OR ("list"::text = 'WHOLESALE' AND "currency" = 'USD')
);
ALTER TABLE "variant_prices" DROP CONSTRAINT "ck_variant_prices_list_currency";
ALTER TABLE "variant_prices" ADD CONSTRAINT "ck_variant_prices_list_currency" CHECK (
  ("list"::text = 'RETAIL_SYP' AND "currency" = 'SYP')
  OR ("list"::text = 'RETAIL_LYD' AND "currency" = 'LYD')
  OR ("list"::text = 'RETAIL_USD' AND "currency" = 'USD')
  OR ("list"::text = 'WHOLESALE' AND "currency" = 'USD')
);
