import { PrismaClient } from '@prisma/client';
import { normalizeDomainDates } from '../deploy/normalize-domain-dates.mjs';

/*
 * Local twin of the deploy step: the same implementation the release runs as plain Node
 * (deploy/normalize-domain-dates.mjs). Idempotent; run after a database backup when needed.
 */
async function main() {
  const prisma = new PrismaClient();
  try {
    const summary = await normalizeDomainDates(prisma, { log: (line) => console.log(line) });
    console.log(`[normalize-domain-dates] done: ${summary.totalUpdated} row(s) updated`);
    if (summary.totalUpdated === 0) {
      console.log('[normalize-domain-dates] nothing to do (already normalised)');
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('[normalize-domain-dates] failed:', error);
  process.exit(1);
});
