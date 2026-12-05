-- Membership phase 3 (ADR-021; owner, 2026-12-05): points expire a year after they were earned,
-- and a member gets gift points in the month of their birthday. Both run by themselves each day.

ALTER TABLE "loyalty_settings"
  -- 0: points never expire.
  ADD COLUMN "expiry_months"   INTEGER NOT NULL DEFAULT 12,
  -- 0: no birthday gift.
  ADD COLUMN "birthday_points" INTEGER NOT NULL DEFAULT 100,
  ADD CONSTRAINT "ck_loyalty_settings_phase3" CHECK (
    "expiry_months" BETWEEN 0 AND 120 AND "birthday_points" BETWEEN 0 AND 1000000
  );

ALTER TABLE "loyalty_entries"
  DROP CONSTRAINT "ck_loyalty_entries_kind",
  ADD CONSTRAINT "ck_loyalty_entries_kind" CHECK ("kind" IN ('EARN', 'REDEEM', 'REVERSE', 'RETURN', 'ADJUST', 'REVALUE', 'EXPIRE', 'BIRTHDAY')),
  DROP CONSTRAINT "ck_loyalty_entries_sign",
  ADD CONSTRAINT "ck_loyalty_entries_sign" CHECK (
    ("kind" IN ('EARN', 'RETURN', 'BIRTHDAY') AND "points" > 0)
    OR ("kind" IN ('REDEEM', 'REVERSE', 'EXPIRE') AND "points" < 0)
    OR ("kind" = 'ADJUST' AND "points" <> 0)
    OR ("kind" = 'REVALUE' AND "points" = 0 AND "value_base" <> 0)
  );
