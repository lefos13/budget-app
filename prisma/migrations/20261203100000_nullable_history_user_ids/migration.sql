-- Ticket #19 / ADR-0003: account deletion keeps shared-budget history.
--
-- A deleted account's rows in a shared budget must survive with no author, so the historical
-- user references become nullable with ON DELETE SET NULL. Additive only: every existing row is
-- copied verbatim into the rebuilt tables (SQLite has no ALTER COLUMN, so Prisma's table rebuild
-- is the supported path). Indexes are recreated exactly as they were, and the `rfCode` column
-- added by the previous migration is carried over untouched.

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ActivityLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "walletId" TEXT NOT NULL,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "details" TEXT NOT NULL,
    "timestamp" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ActivityLog_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ActivityLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_ActivityLog" ("action", "details", "id", "timestamp", "userId", "walletId") SELECT "action", "details", "id", "timestamp", "userId", "walletId" FROM "ActivityLog";
DROP TABLE "ActivityLog";
ALTER TABLE "new_ActivityLog" RENAME TO "ActivityLog";
CREATE TABLE "new_Expense" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "walletId" TEXT NOT NULL,
    "userId" TEXT,
    "categoryId" TEXT,
    "invoiceId" TEXT,
    "title" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "date" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notes" TEXT,
    "savingsFundedAmount" REAL NOT NULL DEFAULT 0,
    "isRecurring" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Expense_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Expense_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Expense_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Expense_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "InvoiceBill" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Expense" ("amount", "categoryId", "createdAt", "date", "id", "invoiceId", "isRecurring", "notes", "savingsFundedAmount", "title", "userId", "walletId") SELECT "amount", "categoryId", "createdAt", "date", "id", "invoiceId", "isRecurring", "notes", "savingsFundedAmount", "title", "userId", "walletId" FROM "Expense";
DROP TABLE "Expense";
ALTER TABLE "new_Expense" RENAME TO "Expense";
CREATE TABLE "new_MonthBonus" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "walletId" TEXT NOT NULL,
    "userId" TEXT,
    "monthKey" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "label" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MonthBonus_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MonthBonus_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_MonthBonus" ("amount", "createdAt", "id", "label", "monthKey", "userId", "walletId") SELECT "amount", "createdAt", "id", "label", "monthKey", "userId", "walletId" FROM "MonthBonus";
DROP TABLE "MonthBonus";
ALTER TABLE "new_MonthBonus" RENAME TO "MonthBonus";
CREATE INDEX "MonthBonus_walletId_monthKey_idx" ON "MonthBonus"("walletId", "monthKey");
CREATE TABLE "new_PlannedExpense" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "walletId" TEXT NOT NULL,
    "userId" TEXT,
    "categoryId" TEXT,
    "title" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "expectedDate" DATETIME NOT NULL,
    "trackFromMonth" TEXT,
    "notes" TEXT,
    "rfCode" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "savingsBucketId" TEXT,
    "realizedExpenseId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "PlannedExpense_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PlannedExpense_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PlannedExpense_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "Category" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PlannedExpense_realizedExpenseId_fkey" FOREIGN KEY ("realizedExpenseId") REFERENCES "Expense" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PlannedExpense_savingsBucketId_fkey" FOREIGN KEY ("savingsBucketId") REFERENCES "SavingsBucket" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_PlannedExpense" ("amount", "categoryId", "createdAt", "expectedDate", "id", "notes", "realizedExpenseId", "rfCode", "savingsBucketId", "status", "title", "trackFromMonth", "updatedAt", "userId", "walletId") SELECT "amount", "categoryId", "createdAt", "expectedDate", "id", "notes", "realizedExpenseId", "rfCode", "savingsBucketId", "status", "title", "trackFromMonth", "updatedAt", "userId", "walletId" FROM "PlannedExpense";
DROP TABLE "PlannedExpense";
ALTER TABLE "new_PlannedExpense" RENAME TO "PlannedExpense";
CREATE UNIQUE INDEX "PlannedExpense_realizedExpenseId_key" ON "PlannedExpense"("realizedExpenseId");
CREATE INDEX "PlannedExpense_walletId_expectedDate_idx" ON "PlannedExpense"("walletId", "expectedDate");
CREATE INDEX "PlannedExpense_savingsBucketId_idx" ON "PlannedExpense"("savingsBucketId");
CREATE TABLE "new_SavingsTransaction" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "walletId" TEXT NOT NULL,
    "bucketId" TEXT NOT NULL,
    "userId" TEXT,
    "type" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "date" DATETIME NOT NULL,
    "transferGroupId" TEXT,
    "plannedExpenseId" TEXT,
    "expenseId" TEXT,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SavingsTransaction_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "Wallet" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SavingsTransaction_bucketId_fkey" FOREIGN KEY ("bucketId") REFERENCES "SavingsBucket" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SavingsTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "SavingsTransaction_plannedExpenseId_fkey" FOREIGN KEY ("plannedExpenseId") REFERENCES "PlannedExpense" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "SavingsTransaction_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_SavingsTransaction" ("amount", "bucketId", "createdAt", "date", "expenseId", "id", "note", "plannedExpenseId", "transferGroupId", "type", "userId", "walletId") SELECT "amount", "bucketId", "createdAt", "date", "expenseId", "id", "note", "plannedExpenseId", "transferGroupId", "type", "userId", "walletId" FROM "SavingsTransaction";
DROP TABLE "SavingsTransaction";
ALTER TABLE "new_SavingsTransaction" RENAME TO "SavingsTransaction";
CREATE INDEX "SavingsTransaction_walletId_date_idx" ON "SavingsTransaction"("walletId", "date");
CREATE INDEX "SavingsTransaction_bucketId_idx" ON "SavingsTransaction"("bucketId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

