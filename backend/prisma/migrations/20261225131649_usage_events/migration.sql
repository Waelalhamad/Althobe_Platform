-- ADR-031: how the platform is used. Two new tables; nothing existing changes.
CREATE TABLE "usage_events" (
    "id" BIGSERIAL NOT NULL,
    "kind" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "code" TEXT,
    "action" TEXT,
    "duration_ms" INTEGER,
    "device_id" UUID NOT NULL,
    "device" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "usage_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ck_usage_events_kind" CHECK ("kind" IN ('PAGE', 'TIME', 'ERROR', 'NO_RESULT', 'PRINT'))
);

CREATE TABLE "usage_weeks" (
    "week_start" DATE NOT NULL,
    "summary" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "usage_weeks_pkey" PRIMARY KEY ("week_start")
);

CREATE INDEX "idx_usage_events_created" ON "usage_events"("created_at");

ALTER TABLE "usage_events" ADD CONSTRAINT "usage_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
