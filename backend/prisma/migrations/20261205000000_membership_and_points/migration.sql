-- Membership and points (ADR-021; owner, 2026-12-05: points now, one tier, any customer who
-- asks, the Syrian store only). A member collects points on store purchases and spends them as
-- a discount; the points are a debt of the store, posted to 2105 with each shift.

CREATE SEQUENCE "member_no_seq" AS INTEGER START WITH 1 MINVALUE 1 NO CYCLE;

CREATE TABLE "members" (
  "id"         UUID           NOT NULL,
  -- Shown as KSH-000127, on the card as a barcode and a QR code.
  "member_no"  INTEGER        NOT NULL DEFAULT nextval('member_no_seq'),
  "name_ar"    TEXT           NOT NULL,
  "name_en"    TEXT,
  -- Digits only, one member per phone.
  "phone"      TEXT           NOT NULL,
  "birth_date" DATE,
  "notes"      TEXT,
  "branch"     CHAR(2)        NOT NULL DEFAULT 'SY',
  "is_active"  BOOLEAN        NOT NULL DEFAULT true,
  "created_by" UUID           NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "members_pkey" PRIMARY KEY ("id")
);
ALTER SEQUENCE "member_no_seq" OWNED BY "members"."member_no";
CREATE UNIQUE INDEX "members_member_no_key" ON "members" ("member_no");
CREATE UNIQUE INDEX "members_phone_key" ON "members" ("phone");
CREATE INDEX "idx_members_name_ar" ON "members" ("name_ar");
ALTER TABLE "members"
  ADD CONSTRAINT "members_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ck_members_name_ar" CHECK (btrim("name_ar") <> ''),
  ADD CONSTRAINT "ck_members_phone" CHECK ("phone" ~ '^[0-9]{6,15}$'),
  ADD CONSTRAINT "ck_members_branch" CHECK ("branch" IN ('SY', 'LY'));

-- Every change to a balance, never edited: the balance is the sum of points.
CREATE TABLE "loyalty_entries" (
  "id"               UUID           NOT NULL,
  "kind"             TEXT           NOT NULL,
  "member_id"        UUID,
  "points"           INTEGER        NOT NULL,
  -- USD cents, same sign as the points.
  "value_base"       BIGINT         NOT NULL,
  "sale_id"          UUID,
  "journal_entry_id" UUID,
  "note"             TEXT,
  "created_by"       UUID           NOT NULL,
  "created_at"       TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "loyalty_entries_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "idx_loyalty_entries_member" ON "loyalty_entries" ("member_id", "created_at");
CREATE INDEX "idx_loyalty_entries_sale" ON "loyalty_entries" ("sale_id");
ALTER TABLE "loyalty_entries"
  ADD CONSTRAINT "loyalty_entries_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "loyalty_entries_sale_id_fkey" FOREIGN KEY ("sale_id") REFERENCES "pos_sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "loyalty_entries_journal_entry_id_fkey" FOREIGN KEY ("journal_entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "loyalty_entries_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ck_loyalty_entries_kind" CHECK ("kind" IN ('EARN', 'REDEEM', 'REVERSE', 'RETURN', 'ADJUST', 'REVALUE')),
  -- A revaluation is of all points at once; everything else belongs to one member.
  ADD CONSTRAINT "ck_loyalty_entries_member" CHECK (("kind" = 'REVALUE') = ("member_id" IS NULL)),
  ADD CONSTRAINT "ck_loyalty_entries_sign" CHECK (
    ("kind" IN ('EARN', 'RETURN') AND "points" > 0)
    OR ("kind" IN ('REDEEM', 'REVERSE') AND "points" < 0)
    OR ("kind" = 'ADJUST' AND "points" <> 0)
    OR ("kind" = 'REVALUE' AND "points" = 0 AND "value_base" <> 0)
  ),
  ADD CONSTRAINT "ck_loyalty_entries_sale" CHECK (("kind" IN ('EARN', 'REDEEM', 'REVERSE', 'RETURN')) = ("sale_id" IS NOT NULL));
CREATE TRIGGER "trg_loyalty_entries_append_only"
  BEFORE UPDATE OR DELETE ON "loyalty_entries"
  FOR EACH ROW EXECUTE FUNCTION "reject_mutation"();

CREATE TABLE "loyalty_settings" (
  "id"                SMALLINT       NOT NULL DEFAULT 1,
  "enabled"           BOOLEAN        NOT NULL DEFAULT true,
  "points_per_usd"    INTEGER        NOT NULL DEFAULT 1,
  "point_value_cents" INTEGER        NOT NULL DEFAULT 5,
  "min_redeem"        INTEGER        NOT NULL DEFAULT 20,
  "updated_by"        UUID,
  "updated_at"        TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "loyalty_settings_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "loyalty_settings"
  ADD CONSTRAINT "loyalty_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "ck_loyalty_settings_one_row" CHECK ("id" = 1),
  ADD CONSTRAINT "ck_loyalty_settings_values" CHECK (
    "points_per_usd" BETWEEN 1 AND 1000 AND "point_value_cents" BETWEEN 1 AND 10000 AND "min_redeem" >= 1
  );
-- The owner's starting rules: 1 point per dollar, a point worth 5 cents (5% back).
INSERT INTO "loyalty_settings" ("id") VALUES (1);

-- A receipt's member and points. pos_sales is append-only; new columns with defaults are not
-- updates of existing rows.
ALTER TABLE "pos_sales"
  ADD COLUMN "member_id"     UUID,
  ADD COLUMN "points_spent"  INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "points_syp"    BIGINT  NOT NULL DEFAULT 0,
  ADD COLUMN "points_base"   BIGINT  NOT NULL DEFAULT 0,
  ADD COLUMN "points_earned" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "pos_sales_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "members"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "ck_pos_sales_points" CHECK (
    "points_spent" >= 0 AND "points_syp" >= 0 AND "points_base" >= 0 AND "points_earned" >= 0
    AND ("member_id" IS NOT NULL OR ("points_spent" = 0 AND "points_earned" = 0))
  );
CREATE INDEX "idx_pos_sales_member_id" ON "pos_sales" ("member_id");
