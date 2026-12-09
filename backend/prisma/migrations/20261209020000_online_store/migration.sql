-- كشخة's online store (ADR-024): which products the store shows, under what address and title.
-- No row, or not published: the product is hidden from the store.

-- CreateTable
CREATE TABLE "store_listings" (
    "product_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "published_at" TIMESTAMPTZ(3),
    "updated_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "store_listings_pkey" PRIMARY KEY ("product_id"),
    -- An address is lowercase letters (Arabic or Latin), digits and single hyphens.
    CONSTRAINT "ck_store_listings_slug" CHECK ("slug" ~ '^[a-z0-9ء-ي]+(-[a-z0-9ء-ي]+)*$' AND length("slug") <= 80),
    CONSTRAINT "ck_store_listings_published_at" CHECK (NOT "is_published" OR "published_at" IS NOT NULL)
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_store_listings_slug" ON "store_listings"("slug");

-- CreateIndex
CREATE INDEX "idx_store_listings_is_published" ON "store_listings"("is_published");

-- AddForeignKey
ALTER TABLE "store_listings" ADD CONSTRAINT "store_listings_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_listings" ADD CONSTRAINT "store_listings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
