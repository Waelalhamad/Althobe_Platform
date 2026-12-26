-- ADR-033: the file a photo came from when a whole folder is sent at once. Sending the folder again
-- (a dropped connection, another computer) adds only what is missing.
ALTER TABLE "product_photos" ADD COLUMN "source_name" TEXT;
CREATE UNIQUE INDEX "uq_product_photos_source_name" ON "product_photos"("product_id", "source_name")
  WHERE "source_name" IS NOT NULL AND "deleted_at" IS NULL;
