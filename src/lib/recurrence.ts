import {
  addDaysToCalendarDateKey,
  calendarDateKeyFromParts,
  calendarDateKeyToUtcDate,
  calendarDateParts,
  compareCalendarDates,
  daysInCalendarMonth,
  toCalendarDateKey,
} from './calendar-date';

/**
 * Recurrence utilities for Aura Budget upcoming payments.
 * Domain dates are calendar dates stored at UTC midnight; every result is normalised back to that
 * form, so a roll-forward never carries a legacy time-of-day into a new row.
 */

export function addRecurrenceInterval(date: Date | string, interval: string): Date | null {
  if (!date || (typeof date !== 'string' && !(date instanceof Date))) {
    return null;
  }
  if (typeof interval !== 'string') {
    return null;
  }

  const normalized = interval.trim().toUpperCase();
  const { year, monthIndex, day } = calendarDateParts(date);

  if (normalized === 'WEEKLY') {
    return calendarDateKeyToUtcDate(addDaysToCalendarDateKey(toCalendarDateKey(date), 7));
  }

  let monthsToAdd: number;
  if (normalized === 'MONTHLY') {
    monthsToAdd = 1;
  } else if (normalized === 'QUARTERLY') {
    monthsToAdd = 3;
  } else if (normalized === 'YEARLY') {
    monthsToAdd = 12;
  } else {
    return null;
  }

  const totalMonth = monthIndex + monthsToAdd;
  const targetYear = year + Math.floor(totalMonth / 12);
  const targetMonth = ((totalMonth % 12) + 12) % 12;
  // Day 0 of the following month yields the last day of the target month.
  const daysInTargetMonth = daysInCalendarMonth(targetYear, targetMonth);
  const targetDay = Math.min(day, daysInTargetMonth);

  return calendarDateKeyToUtcDate(calendarDateKeyFromParts(targetYear, targetMonth, targetDay));
}

/**
 * The interval a settled row rolls forward by, or null when it repeats no more. A subscription
 * stored without an interval counts as monthly (rows from before repeating payments were unified).
 * Settling and undoing a settle read this one rule, so they always agree on the next occurrence.
 */
export function rollForwardInterval(invoice: {
  type?: string | null;
  isRecurring?: boolean | null;
  recurrenceInterval?: string | null;
}): string | null {
  const interval = invoice.recurrenceInterval;
  const hasInterval = Boolean(interval) && interval !== 'NONE';
  if (invoice.type === 'SUBSCRIPTION') return hasInterval ? (interval as string) : 'MONTHLY';
  return invoice.isRecurring && hasInterval ? (interval as string) : null;
}

export interface RecurringOccurrence {
  seriesId: string;
  type?: string | null;
  status: string;
  dueDate: Date | string;
  amount: number;
  isRecurring?: boolean;
  recurrenceInterval?: string | null;
}

export function isRecurringInvoice(inv: Pick<RecurringOccurrence, 'type' | 'isRecurring' | 'recurrenceInterval'>): boolean {
  return inv.type === 'SUBSCRIPTION' || Boolean(inv.isRecurring && inv.recurrenceInterval && inv.recurrenceInterval !== 'NONE');
}

/** Monthly-normalised cost of one occurrence of a recurring series. */
export function monthlyEquivalent(amount: number, interval: string | null | undefined): number {
  switch (interval) {
    case 'WEEKLY':
      return (amount * 52) / 12;
    case 'QUARTERLY':
      return amount / 3;
    case 'YEARLY':
      return amount / 12;
    default:
      return amount;
  }
}

/** Calendar-date ordering of an occurrence; a legacy time-of-day cannot move it across a day. */
function dueKey(inv: Pick<RecurringOccurrence, 'dueDate'>): string {
  return toCalendarDateKey(inv.dueDate);
}

/** Groups rows by `seriesId`; each series' rows are sorted by due date ascending. */
function groupSeries<T extends RecurringOccurrence>(invoices: T[]): T[][] {
  const series = new Map<string, T[]>();
  for (const inv of invoices) {
    const rows = series.get(inv.seriesId);
    if (rows) rows.push(inv);
    else series.set(inv.seriesId, [inv]);
  }
  const groups = [...series.values()];
  for (const rows of groups) rows.sort((a, b) => compareCalendarDates(dueKey(a), dueKey(b)));
  return groups;
}

/** Earliest unpaid row of a date-sorted, non-empty series, else its latest row. */
function pickNextFromSeries<T extends RecurringOccurrence>(rows: T[]): T {
  return rows.find((r) => r.status !== 'PAID') ?? rows[rows.length - 1];
}

/**
 * Month-independent catalogue view (`/recurring`): collapses each recurring series (shared `seriesId`) to its
 * next relevant occurrence — the earliest unpaid one (PENDING or OVERDUE), else the latest. Ordered by due date.
 */
export function pickNextOccurrences<T extends RecurringOccurrence>(invoices: T[]): T[] {
  return groupSeries(invoices)
    .map(pickNextFromSeries)
    .sort((a, b) => compareCalendarDates(dueKey(a), dueKey(b)));
}

/**
 * Paying a recurring invoice rolls it forward into a new row, so one series (shared `seriesId`) is stored as
 * many rows. Collapses each series to the single occurrence relevant for the month window: the earliest unpaid
 * occurrence due in the window, else the last one due in the window, else the earliest unpaid occurrence
 * overall, else the latest occurrence. Result is ordered by due date.
 */
export function pickSeriesOccurrences<T extends RecurringOccurrence>(
  invoices: T[],
  monthStart: Date | string,
  monthEnd: Date | string
): T[] {
  const startKey = toCalendarDateKey(monthStart);
  const endKey = toCalendarDateKey(monthEnd);
  return groupSeries(invoices)
    .map((rows) => {
      const inMonth = rows.filter((r) => {
        const key = dueKey(r);
        return compareCalendarDates(key, startKey) >= 0 && compareCalendarDates(key, endKey) <= 0;
      });
      return pickNextFromSeries(inMonth.length > 0 ? inMonth : rows);
    })
    .sort((a, b) => compareCalendarDates(dueKey(a), dueKey(b)));
}
