-- Greek DIAS payment reference (ISO 11649) on both kinds of upcoming payment.
-- Additive only: existing rows keep a NULL reference, `invoiceNumber` is untouched.
ALTER TABLE "InvoiceBill" ADD COLUMN "rfCode" TEXT;
ALTER TABLE "PlannedExpense" ADD COLUMN "rfCode" TEXT;
