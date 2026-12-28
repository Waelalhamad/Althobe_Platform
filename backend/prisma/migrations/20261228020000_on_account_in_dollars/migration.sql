-- ADR-038: a sale on the account of a customer kept in dollars. on_account stays the part of the
-- bill in pounds; on_account_usd is what they owe for it, in cents (on a refund: what came off).
ALTER TABLE "pos_sales" ADD COLUMN "on_account_usd" BIGINT NOT NULL DEFAULT 0,
  ADD CONSTRAINT "ck_pos_sales_on_account_usd" CHECK ("on_account_usd" >= 0 AND ("on_account_usd" = 0 OR "on_account" > 0));
