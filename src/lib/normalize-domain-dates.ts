import type { PrismaClient } from '@prisma/client';
import { APP_TIME_ZONE, calendarDateKeyToUtcDate, toCalendarDateKey } from './calendar-date';

/**
 * One-off, idempotent normalisation of stored domain dates.
 *
 * Domain dates are calendar dates stored at UTC midnight. Rows written before the date rule (seed
 * data, imports, older forms) can sit at a local midnight, which the calendar used to read a day
 * early. This rewrites every such row to UTC midnight of its Europe/Athens calendar date, counts
 * what changed per table and is safe to run again: normalised rows are left untouched.
 */

export interface NormalizeTableCount {
  table: string;
  field: string;
  scanned: number;
  updated: number;
}

export interface NormalizeSummary {
  tables: NormalizeTableCount[];
  totalUpdated: number;
}

interface NormalizeOptions {
  /** Restrict to one wallet (tests); production runs over every row. */
  walletId?: string;
  timeZone?: string;
  /** Receives one human-readable line per table. */
  log?: (line: string) => void;
}

type DateField = 'dueDate' | 'paidAt' | 'expectedDate' | 'date';

interface TableSpec {
  table: string;
  field: DateField;
  model: 'invoiceBill' | 'plannedExpense' | 'expense';
  nullable?: boolean;
}

const TABLES: TableSpec[] = [
  { table: 'invoiceBill', field: 'dueDate', model: 'invoiceBill' },
  { table: 'invoiceBill', field: 'paidAt', model: 'invoiceBill', nullable: true },
  { table: 'plannedExpense', field: 'expectedDate', model: 'plannedExpense' },
  { table: 'expense', field: 'date', model: 'expense' },
];

function normalisedTime(value: Date, timeZone: string): number {
  return calendarDateKeyToUtcDate(toCalendarDateKey(value, timeZone))!.getTime();
}

export async function normalizeDomainDates(
  db: PrismaClient,
  options: NormalizeOptions = {}
): Promise<NormalizeSummary> {
  const { walletId, timeZone = APP_TIME_ZONE, log } = options;
  const walletFilter = walletId ? { where: { walletId } } : {};
  const tables: NormalizeTableCount[] = [];

  for (const spec of TABLES) {
    const rows = (await (db[spec.model] as unknown as {
      findMany: (args: unknown) => Promise<Record<string, unknown>[]>;
    }).findMany({
      ...walletFilter,
      select: { id: true, [spec.field]: true },
    })) as { id: string; [key: string]: unknown }[];

    let updated = 0;
    for (const row of rows) {
      const current = row[spec.field];
      if (!(current instanceof Date)) continue;
      const target = normalisedTime(current, timeZone);
      if (target === current.getTime()) continue;

      await (db[spec.model] as unknown as {
        update: (args: unknown) => Promise<unknown>;
      }).update({
        where: { id: row.id },
        data: { [spec.field]: new Date(target) },
      });
      updated += 1;
    }

    const count = { table: spec.table, field: spec.field, scanned: rows.length, updated };
    tables.push(count);
    log?.(`[normalize-domain-dates] ${spec.table}.${spec.field}: ${updated} updated of ${rows.length} scanned`);
  }

  return { tables, totalUpdated: tables.reduce((sum, table) => sum + table.updated, 0) };
}
