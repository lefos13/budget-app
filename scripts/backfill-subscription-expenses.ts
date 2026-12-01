import { PrismaClient } from '@prisma/client';
import { backfillSubscriptionExpenses } from '../deploy/backfill-subscription-expenses.mjs';

/*
 * Local twin of the deploy step: the same implementation the release runs as plain Node
 * (deploy/backfill-subscription-expenses.mjs). Idempotent; run after a database backup when needed.
 */
async function main() {
  const prisma = new PrismaClient();
  try {
    const summary = await backfillSubscriptionExpenses(prisma, { log: (line) => console.log(line) });
    console.log(
      `[backfill-subscription-expenses] done: ${summary.created} expense(s) created, ` +
        `${summary.monthsChecked} month(s) checked across ${summary.wallets.length} wallet(s)`
    );
    if (summary.created === 0) {
      console.log('[backfill-subscription-expenses] nothing to do (already backfilled)');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('[backfill-subscription-expenses] failed:', error);
  process.exit(1);
});
