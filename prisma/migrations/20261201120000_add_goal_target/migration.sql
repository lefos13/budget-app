-- Additive: a goal can carry its own target amount and target month (free-standing goals, #12).
-- Existing buckets keep NULL/NULL and behave exactly as before (per-expense rule, auto-close).
ALTER TABLE "SavingsBucket" ADD COLUMN "targetAmount" REAL;
ALTER TABLE "SavingsBucket" ADD COLUMN "targetMonth" TEXT;
