-- Additive: a savings sub-bucket remembers whether it was created by linking a planned payment
-- (`createdFromPayment`). A payment-linked bucket still closes when its last payment is gone; a goal
-- the household created directly (target optional) stays open until they close it.
-- Existing buckets that any planned expense references are marked as payment-linked.
ALTER TABLE "SavingsBucket" ADD COLUMN "createdFromPayment" BOOLEAN NOT NULL DEFAULT false;
UPDATE "SavingsBucket" SET "createdFromPayment" = true
WHERE "id" IN (SELECT DISTINCT "savingsBucketId" FROM "PlannedExpense" WHERE "savingsBucketId" IS NOT NULL);
