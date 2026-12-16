-- Shelves from a fixed list per location (ADR-025, 2026-12-16), instead of typed text. Nothing
-- was placed on a typed shelf yet: the earlier migration was never deployed.

-- CreateTable
CREATE TABLE "shelves" (
    "id" UUID NOT NULL,
    "location_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "shelves_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_shelves_location_code" ON "shelves"("location_id", "code");

-- AddForeignKey
ALTER TABLE "shelves" ADD CONSTRAINT "shelves_location_id_fkey" FOREIGN KEY ("location_id") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- A product now points at a shelf of the list.
DELETE FROM "product_shelves";
ALTER TABLE "product_shelves" DROP COLUMN "shelf",
ADD COLUMN     "shelf_id" UUID NOT NULL;

-- CreateIndex
CREATE INDEX "idx_product_shelves_shelf" ON "product_shelves"("shelf_id");

-- AddForeignKey
ALTER TABLE "product_shelves" ADD CONSTRAINT "product_shelves_shelf_id_fkey" FOREIGN KEY ("shelf_id") REFERENCES "shelves"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
