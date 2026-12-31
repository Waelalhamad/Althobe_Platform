-- ADR-046: a warning the owner has answered: for good ("I checked, it is right"), or for a week.
CREATE TABLE "alert_dismissals" (
  "key"           TEXT NOT NULL,
  -- Null: for good.
  "until"         TIMESTAMPTZ(3),
  "dismissed_by"  UUID NOT NULL,
  "dismissed_at"  TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "alert_dismissals_pkey" PRIMARY KEY ("key"),
  CONSTRAINT "alert_dismissals_dismissed_by_fkey" FOREIGN KEY ("dismissed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
