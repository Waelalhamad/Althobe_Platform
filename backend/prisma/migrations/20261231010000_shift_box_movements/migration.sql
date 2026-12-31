-- ADR-045: what vouchers moved in or out of the drawer while the shift was open, kept as it stood when
-- the shift closed. Null: closed before this, when the drawer was counted without them.
ALTER TABLE "pos_shift_cash" ADD COLUMN "moved" BIGINT;
