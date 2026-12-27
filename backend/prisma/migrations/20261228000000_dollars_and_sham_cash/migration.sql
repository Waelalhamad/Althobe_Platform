-- ADR-036: how a payment came: notes in the drawer, or the shop's Sham Cash wallet. Everything
-- recorded so far was notes. pos_payments is append-only; a column with a default touches no row.
ALTER TABLE "pos_payments" ADD COLUMN "method" TEXT NOT NULL DEFAULT 'CASH';
ALTER TABLE "pos_payments" DROP CONSTRAINT "pos_payments_pkey",
  ADD CONSTRAINT "pos_payments_pkey" PRIMARY KEY ("sale_id", "method", "currency"),
  ADD CONSTRAINT "ck_pos_payments_method" CHECK ("method" = 'CASH' OR ("method" = 'SHAM_CASH' AND "currency" IN ('SYP', 'USD')));

-- ADR-036: the wallet customers pay into: one, set by the owner.
CREATE TABLE "sham_cash_wallet" (
  "id"         SMALLINT       NOT NULL DEFAULT 1,
  "address"    TEXT           NOT NULL,
  "owner_name" TEXT           NOT NULL,
  "is_active"  BOOLEAN        NOT NULL DEFAULT true,
  "updated_by" UUID           NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "sham_cash_wallet_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ck_sham_cash_wallet_one" CHECK ("id" = 1),
  CONSTRAINT "ck_sham_cash_wallet_address" CHECK ("address" ~ '^[0-9a-f]{32}$')
);
ALTER TABLE "sham_cash_wallet"
  ADD CONSTRAINT "sham_cash_wallet_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
