-- ADR-026: the till keeps selling without internet and sends its sales when it is back.
-- client_ref: the sale's own id, made on the till before it is sent; one sale, one receipt, however
-- many times it is sent. offline: sold while the till had no internet, at the price and rates the
-- till held then.
ALTER TABLE "pos_sales"
  ADD COLUMN "client_ref" UUID,
  ADD COLUMN "offline" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "uq_pos_sales_client_ref" ON "pos_sales" ("client_ref");
