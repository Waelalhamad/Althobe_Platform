-- كشخة's online store, orders (ADR-024): the store's details, where it delivers, and orders paid
-- on delivery with their lines and history.

-- CreateTable
CREATE TABLE "store_settings" (
    "id" SMALLINT NOT NULL DEFAULT 1,
    "whatsapp" TEXT,
    "phone" TEXT,
    "address" TEXT,
    "hours" TEXT,
    "instagram" TEXT,
    "facebook" TEXT,
    "tiktok" TEXT,
    "announcement" TEXT,
    "pickup" BOOLEAN NOT NULL DEFAULT true,
    "updated_by" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "store_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_store_settings_one_row" CHECK ("id" = 1)
);

-- CreateTable
CREATE TABLE "delivery_zones" (
    "code" TEXT NOT NULL,
    "fee" BIGINT,
    "days" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "delivery_zones_pkey" PRIMARY KEY ("code"),
    CONSTRAINT "ck_delivery_zones_fee" CHECK ("fee" IS NULL OR "fee" >= 0)
);

-- CreateTable
CREATE TABLE "online_orders" (
    "id" UUID NOT NULL,
    "number" SERIAL NOT NULL,
    "token" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "fulfilment" TEXT NOT NULL,
    "customer_name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "zone_code" TEXT,
    "address" TEXT,
    "notes" TEXT,
    "currency" TEXT NOT NULL,
    "syp_rate" TEXT,
    "subtotal" BIGINT NOT NULL,
    "delivery_fee" BIGINT,
    "total" BIGINT NOT NULL,
    "sale_id" UUID,
    "cancel_reason" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "online_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_online_orders_status" CHECK ("status" IN ('NEW', 'CONFIRMED', 'SHIPPED', 'READY', 'DELIVERED', 'CANCELLED')),
    CONSTRAINT "ck_online_orders_fulfilment" CHECK ("fulfilment" IN ('DELIVERY', 'PICKUP')),
    -- A delivery goes to a governorate and an address; a pickup is collected at the branch.
    CONSTRAINT "ck_online_orders_delivery" CHECK ("fulfilment" = 'PICKUP' OR ("zone_code" IS NOT NULL AND "address" IS NOT NULL)),
    CONSTRAINT "ck_online_orders_currency" CHECK ("currency" IN ('SYP', 'USD')),
    CONSTRAINT "ck_online_orders_money" CHECK ("subtotal" > 0 AND ("delivery_fee" IS NULL OR "delivery_fee" >= 0) AND "total" = "subtotal" + COALESCE("delivery_fee", 0)),
    CONSTRAINT "ck_online_orders_delivered" CHECK ("status" <> 'DELIVERED' OR "sale_id" IS NOT NULL)
);

-- Order numbers start at 1001, so the first customer is not order «1».
ALTER SEQUENCE "online_orders_number_seq" RESTART WITH 1001;

-- CreateTable
CREATE TABLE "online_order_lines" (
    "order_id" UUID NOT NULL,
    "line_no" SMALLINT NOT NULL,
    "variant_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "size" TEXT,
    "quantity" INTEGER NOT NULL,
    "unit_price" BIGINT NOT NULL,

    CONSTRAINT "online_order_lines_pkey" PRIMARY KEY ("order_id","line_no"),
    CONSTRAINT "ck_online_order_lines_quantity" CHECK ("quantity" > 0),
    CONSTRAINT "ck_online_order_lines_unit_price" CHECK ("unit_price" > 0)
);

-- CreateTable
CREATE TABLE "online_order_events" (
    "id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "status" TEXT NOT NULL,
    "note" TEXT,
    "actor_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "online_order_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_online_orders_number" ON "online_orders"("number");

-- CreateIndex
CREATE UNIQUE INDEX "uq_online_orders_token" ON "online_orders"("token");

-- CreateIndex
CREATE INDEX "idx_online_orders_status_created_at" ON "online_orders"("status", "created_at");

-- CreateIndex
CREATE INDEX "idx_online_orders_phone" ON "online_orders"("phone");

-- CreateIndex
CREATE INDEX "idx_online_order_events_order_id" ON "online_order_events"("order_id");

-- AddForeignKey
ALTER TABLE "store_settings" ADD CONSTRAINT "store_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_order_lines" ADD CONSTRAINT "online_order_lines_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "online_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_order_lines" ADD CONSTRAINT "online_order_lines_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_order_events" ADD CONSTRAINT "online_order_events_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "online_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "online_order_events" ADD CONSTRAINT "online_order_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
