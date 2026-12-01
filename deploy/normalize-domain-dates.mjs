/**
 * One-off, idempotent normalisation of stored domain dates.
 *
 * Domain dates are calendar dates stored at UTC midnight. Rows written before the date rule (seed
 * data, imports, older forms) can sit at a local midnight, which the calendar used to read a day
 * early. This rewrites every such row to UTC midnight of its Europe/Athens calendar date, counts
 * what changed per table and is safe to run again: normalised rows are left untouched.
 *
 * Plain ESM on purpose: the production release ships the standalone server (with @prisma/client)
 * but no tsx or dev dependencies. deploy/deploy-release.sh runs this file directly after
 * `prisma migrate deploy` and before the symlink swap, so a failure aborts the deploy. The local
 * tsx script (scripts/normalize-domain-dates.ts) imports the same function.
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP_TIME_ZONE = 'Europe/Athens';

/** Domain date fields that must be calendar dates at UTC midnight. */
const DATE_TABLES = [
  { table: 'invoiceBill', field: 'dueDate', model: 'invoiceBill' },
  { table: 'invoiceBill', field: 'paidAt', model: 'invoiceBill' },
  { table: 'plannedExpense', field: 'expectedDate', model: 'plannedExpense' },
  { table: 'expense', field: 'date', model: 'expense' },
];

function pad(value) {
  return String(value).padStart(2, '0');
}

/** Calendar date ('YYYY-MM-DD') of an instant in `timeZone`. */
export function calendarDateKeyOf(value, timeZone = APP_TIME_ZONE) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid domain date: ${String(value)}`);
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type) => Number(parts.find((entry) => entry.type === type)?.value);
  return `${String(part('year')).padStart(4, '0')}-${pad(part('month'))}-${pad(part('day'))}`;
}

/** Stored form of a domain date: UTC midnight of its calendar date in `timeZone`. */
export function normalisedDomainDate(value, timeZone = APP_TIME_ZONE) {
  const [year, month, day] = calendarDateKeyOf(value, timeZone).split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

/**
 * Rewrites legacy domain dates and reports counts per table. `walletId` limits the run (tests);
 * production runs over every row. Returns { tables, totalUpdated }.
 */
export async function normalizeDomainDates(db, options = {}) {
  const { walletId, timeZone = APP_TIME_ZONE, log } = options;
  const walletFilter = walletId ? { where: { walletId } } : {};
  const tables = [];

  for (const spec of DATE_TABLES) {
    const rows = await db[spec.model].findMany({
      ...walletFilter,
      select: { id: true, [spec.field]: true },
    });

    let updated = 0;
    for (const row of rows) {
      const current = row[spec.field];
      if (!(current instanceof Date)) continue;
      const target = normalisedDomainDate(current, timeZone).getTime();
      if (target === current.getTime()) continue;

      await db[spec.model].update({
        where: { id: row.id },
        data: { [spec.field]: new Date(target) },
      });
      updated += 1;
    }

    tables.push({ table: spec.table, field: spec.field, scanned: rows.length, updated });
    const line = `[normalize-domain-dates] ${spec.table}.${spec.field}: ${updated} updated of ${rows.length} scanned`;
    if (log) log(line);
    else console.log(line);
  }

  return { tables, totalUpdated: tables.reduce((sum, table) => sum + table.updated, 0) };
}

/**
 * Release entry: the whole normalisation in ONE transaction, so a mid-run failure leaves every row as
 * it was. The old release is still live until the symlink swap and must keep seeing the original data.
 * SQLite gets a generous timeout because the step walks every row.
 */
export async function runNormalizeDomainDates(client, options = {}) {
  return client.$transaction((tx) => normalizeDomainDates(tx, options), {
    maxWait: 10000,
    timeout: 300000,
  });
}

/** Release/local CLI entry: connect with DATABASE_URL, normalise atomically, report, exit non-zero on failure. */
async function main() {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const summary = await runNormalizeDomainDates(prisma);
    console.log(`[normalize-domain-dates] done: ${summary.totalUpdated} row(s) updated`);
    if (summary.totalUpdated === 0) {
      console.log('[normalize-domain-dates] nothing to do (already normalised)');
    }
  } finally {
    await prisma.$disconnect();
  }
}

/** True when this file is the entry point (realpath, so a symlinked temp path still matches). */
function invokedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main().catch((error) => {
    console.error('[normalize-domain-dates] failed:', error);
    process.exit(1);
  });
}
