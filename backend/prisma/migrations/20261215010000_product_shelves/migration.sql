-- Where a product's pieces sit inside a location (ADR-025): typed by staff, not counted.

-- CreateTable
CREATE TABLE "product_shelves" (
    "product_id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "shelf" TEXT NOT NULL,
    "updated_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "product_shelves_pkey" PRIMARY KEY ("product_id","location_id")
);

-- CreateIndex
CREATE INDEX "idx_product_shelves_location" ON "product_shelves"("location_id");

-- AddForeignKey
ALTER TABLE "product_shelves" ADD CONSTRAINT "product_shelves_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_shelves" ADD CONSTRAINT "product_shelves_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_shelves" ADD CONSTRAINT "product_shelves_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
