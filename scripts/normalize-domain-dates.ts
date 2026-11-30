import { PrismaClient } from '@prisma/client';
import { normalizeDomainDates } from '../src/lib/normalize-domain-dates';

/*
 * Deploy step: normalise legacy local-midnight domain dates to UTC midnight of their Europe/Athens
 * calendar date. Idempotent; run after the pre-deploy database backup. Exits non-zero on failure so
 * a deploy can stop rather than run on mixed date rules.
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
