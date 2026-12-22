-- The store's own pricing rate, and the price last printed on each size's labels (ADR-028).

-- CreateTable
CREATE TABLE "shop_rate" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "rate" DECIMAL(18,6) NOT NULL,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shop_rate_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_shop_rate_one_row" CHECK ("id" = 1),
    CONSTRAINT "ck_shop_rate_positive" CHECK ("rate" > 0)
);

-- CreateTable
CREATE TABLE "price_labels" (
    "variant_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "price" BIGINT NOT NULL,
    "printed_by" UUID NOT NULL,
    "printed_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "price_labels_pkey" PRIMARY KEY ("variant_id","location_id")
);

-- CreateIndex
CREATE INDEX "idx_price_labels_location" ON "price_labels"("location_id");

-- AddForeignKey
ALTER TABLE "shop_rate" ADD CONSTRAINT "shop_rate_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "price_labels" ADD CONSTRAINT "price_labels_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "price_labels" ADD CONSTRAINT "price_labels_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "price_labels" ADD CONSTRAINT "price_labels_printed_by_fkey" FOREIGN KEY ("printed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
