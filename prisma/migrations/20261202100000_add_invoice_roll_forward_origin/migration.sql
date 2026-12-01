-- Additive: settling a recurring bill/subscription records which row it created (`rolledFromId`) and
-- which hand-entered look-alike it adopted into the series (`adoptedFromId`), so Αναίρεση removes only
-- what the settlement created and never deletes the household's own row.
-- Existing rows keep NULL/NULL; an undo of an old settlement falls back to matching by series and date.
ALTER TABLE "InvoiceBill" ADD COLUMN "rolledFromId" TEXT;
ALTER TABLE "InvoiceBill" ADD COLUMN "adoptedFromId" TEXT;
