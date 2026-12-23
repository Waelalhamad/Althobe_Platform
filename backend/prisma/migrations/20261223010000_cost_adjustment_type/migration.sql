-- ADR-029: the cost of pieces in stock put right. On its own: Postgres does not let a new enum
-- value be used in the transaction that adds it.
ALTER TYPE "movement_type" ADD VALUE IF NOT EXISTS 'COST_ADJUSTMENT';
