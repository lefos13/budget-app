import {
  compareCalendarDates,
  daysBetweenCalendarDates,
  displayInvoiceStatus,
  isCalendarDateInMonth,
  monthCalendarDateBounds,
  todayCalendarDateKey,
  toCalendarDateKey,
  type CalendarDate,
} from './calendar-date';
import { type MonthKey } from './month';

export interface BaseAlertInvoice {
  id: string;
  title: string;
  amount: number;
  dueDate: string | Date;
  status: 'PENDING' | 'PAID' | 'OVERDUE' | string;
  type?: 'BILL' | 'SUBSCRIPTION' | string;
  category?: { id: string; name: string; color: string; icon: string } | null;
}

type Reference = CalendarDate | Date;

/** Today's calendar date; a Date argument is read in Europe/Athens so callers may keep passing instants. */
function resolveToday(reference: Reference = todayCalendarDateKey()): CalendarDate {
  return typeof reference === 'string' ? reference : todayCalendarDateKey(reference);
}

const dueKey = (invoice: Pick<BaseAlertInvoice, 'dueDate'>): CalendarDate =>
  toCalendarDateKey(invoice.dueDate);

const byDueDate = (a: Pick<BaseAlertInvoice, 'dueDate'>, b: Pick<BaseAlertInvoice, 'dueDate'>): number =>
  compareCalendarDates(dueKey(a), dueKey(b));

/**
 * Day difference between a due date and the reference day (negative = overdue, 0 = today).
 * Both sides are calendar dates, so DST days cannot skew the result.
 */
export function getDueDayDifference(dueDate: Date | string, reference: Reference = todayCalendarDateKey()): number {
  return daysBetweenCalendarDates(toCalendarDateKey(dueDate), resolveToday(reference));
}

/** Due before today (and not settled). Stored status is never consulted here. */
export function isInvoiceOverdue(dueDate: Date | string, reference: Reference = todayCalendarDateKey()): boolean {
  return getDueDayDifference(dueDate, reference) < 0;
}

/** Due in 0 to 3 days (today, tomorrow, in 2 or 3 days). */
export function isInvoiceImminent(dueDate: Date | string, reference: Reference = todayCalendarDateKey()): boolean {
  const diff = getDueDayDifference(dueDate, reference);
  return diff >= 0 && diff <= 3;
}

/** Due in at most 3 days, including anything overdue. */
export function isInvoiceUrgent(dueDate: Date | string, reference: Reference = todayCalendarDateKey()): boolean {
  return getDueDayDifference(dueDate, reference) <= 3;
}

/** The one overdue rule for an invoice row: due before today and not PAID. */
export function isOverdueItem(
  inv: { dueDate: Date | string; status: string },
  reference: Reference = todayCalendarDateKey()
): boolean {
  return displayInvoiceStatus(inv, resolveToday(reference)) === 'OVERDUE';
}

/** Unpaid bills due within the next three days or already overdue, by due date. */
export function getUrgentBills<T extends BaseAlertInvoice>(
  invoices: T[],
  reference: Reference = todayCalendarDateKey()
): T[] {
  return invoices
    .filter((inv) => inv.status !== 'PAID' && isInvoiceUrgent(inv.dueDate, reference))
    .sort(byDueDate);
}

export interface UnpaidMonthResult<T extends BaseAlertInvoice> {
  monthItems: T[];
  carryOverItems: T[];
  monthTotal: number;
  carryOverTotal: number;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * Still-to-pay bills for a month: unpaid items due inside it, and unpaid items due before it
 * (carried over). Subscriptions and one-off bills follow the same rule and the same totals.
 */
export function getUnpaidForMonth<T extends BaseAlertInvoice>(
  invoices: T[],
  monthKey: MonthKey
): UnpaidMonthResult<T> {
  const { start } = monthCalendarDateBounds(monthKey);
  const unpaid = invoices.filter((inv) => inv.status !== 'PAID').sort(byDueDate);
  const monthItems = unpaid.filter((inv) => isCalendarDateInMonth(inv.dueDate, monthKey));
  const carryOverItems = unpaid.filter((inv) => compareCalendarDates(dueKey(inv), start) < 0);

  return {
    monthItems,
    carryOverItems,
    monthTotal: round2(monthItems.reduce((sum, item) => sum + item.amount, 0)),
    carryOverTotal: round2(carryOverItems.reduce((sum, item) => sum + item.amount, 0)),
  };
}

export interface MonthBills<T extends BaseAlertInvoice> {
  /** Every bill whose calendar date is in the month, paid or not. */
  items: T[];
  /** Unpaid bills due in the month (pending + overdue). */
  monthItems: T[];
  carryOverItems: T[];
  pendingCount: number;
  overdueCount: number;
  paidCount: number;
  pendingTotal: number;
  overdueTotal: number;
  paidTotal: number;
  /** All bills due in the month, paid or not. */
  totalAmount: number;
  /** Still to pay this month = pendingTotal + overdueTotal. */
  monthTotal: number;
  carryOverTotal: number;
}

/**
 * The single month-bills selector behind the Calendar ribbon and the month's still-to-pay figure.
 * Pending/overdue are display statuses derived from the date rule, never the stored status.
 */
export function getMonthBills<T extends BaseAlertInvoice>(
  invoices: T[],
  monthKey: MonthKey,
  reference: Reference = todayCalendarDateKey()
): MonthBills<T> {
  const today = resolveToday(reference);
  const items = invoices
    .filter((inv) => isCalendarDateInMonth(inv.dueDate, monthKey))
    .sort(byDueDate);

  let pendingCount = 0;
  let overdueCount = 0;
  let paidCount = 0;
  let pendingTotal = 0;
  let overdueTotal = 0;
  let paidTotal = 0;

  for (const inv of items) {
    const status = displayInvoiceStatus(inv, today);
    if (status === 'PAID') {
      paidCount += 1;
      paidTotal += inv.amount;
    } else if (status === 'OVERDUE') {
      overdueCount += 1;
      overdueTotal += inv.amount;
    } else {
      pendingCount += 1;
      pendingTotal += inv.amount;
    }
  }

  const unpaid = getUnpaidForMonth(invoices, monthKey);
  return {
    items,
    monthItems: unpaid.monthItems,
    carryOverItems: unpaid.carryOverItems,
    pendingCount,
    overdueCount,
    paidCount,
    pendingTotal: round2(pendingTotal),
    overdueTotal: round2(overdueTotal),
    paidTotal: round2(paidTotal),
    totalAmount: round2(pendingTotal + overdueTotal + paidTotal),
    monthTotal: round2(pendingTotal + overdueTotal),
    carryOverTotal: unpaid.carryOverTotal,
  };
}

export interface AlertSummary<T extends BaseAlertInvoice> {
  urgentBills: T[];
  monthItems: T[];
  carryOverItems: T[];
  distinctCount: number;
  hasOverdue: boolean;
  overdueCount: number;
}

/**
 * The alert set is urgent ∪ selected-month unpaid ∪ carry-over. The badge count is the number of
 * distinct invoices, and overdue always comes from the one date rule.
 */
export function getAlertSummary<T extends BaseAlertInvoice>(
  invoices: T[],
  monthKey: MonthKey,
  reference: Reference = todayCalendarDateKey()
): AlertSummary<T> {
  const urgentBills = getUrgentBills(invoices, reference);
  const { monthItems, carryOverItems } = getUnpaidForMonth(invoices, monthKey);

  const alertMap = new Map<string, T>();
  for (const item of [...urgentBills, ...monthItems, ...carryOverItems]) {
    alertMap.set(item.id, item);
  }

  let overdueCount = 0;
  for (const item of alertMap.values()) {
    if (isOverdueItem(item, reference)) overdueCount += 1;
  }

  return {
    urgentBills,
    monthItems,
    carryOverItems,
    distinctCount: alertMap.size,
    hasOverdue: overdueCount > 0,
    overdueCount,
  };
}

/** Distinct alert count for the badge. */
export function getAlertCount<T extends BaseAlertInvoice>(
  invoices: T[],
  monthKey: MonthKey,
  reference: Reference = todayCalendarDateKey()
): number {
  return getAlertSummary(invoices, monthKey, reference).distinctCount;
}

/** Whether any alert item in the set is overdue. */
export function hasOverdueAlerts<T extends BaseAlertInvoice>(
  invoices: T[],
  monthKey: MonthKey,
  reference: Reference = todayCalendarDateKey()
): boolean {
  return getAlertSummary(invoices, monthKey, reference).hasOverdue;
}

export interface AlertBadgeInfo {
  count: number;
  countLabel: string;
  hasOverdue: boolean;
  overdueCount: number;
  color: 'rose' | 'amber';
  isVisible: boolean;
}

/** Pre-computed badge values for the sidebar, top bar, drawer and bottom nav. */
export function getAlertBadgeInfo<T extends BaseAlertInvoice>(
  invoices: T[],
  monthKey: MonthKey,
  reference: Reference = todayCalendarDateKey()
): AlertBadgeInfo {
  const summary = getAlertSummary(invoices, monthKey, reference);
  return {
    count: summary.distinctCount,
    countLabel: summary.distinctCount > 99 ? '99+' : String(summary.distinctCount),
    hasOverdue: summary.hasOverdue,
    overdueCount: summary.overdueCount,
    color: summary.hasOverdue ? 'rose' : 'amber',
    isVisible: summary.distinctCount > 0,
  };
}

/** Rows grouped by calendar date, for the calendar grid and the day agenda. */
export function groupByCalendarDate<T extends BaseAlertInvoice>(invoices: T[]): Map<CalendarDate, T[]> {
  const byDate = new Map<CalendarDate, T[]>();
  for (const inv of invoices) {
    const key = dueKey(inv);
    const rows = byDate.get(key);
    if (rows) rows.push(inv);
    else byDate.set(key, [inv]);
  }
  return byDate;
}

/** Rows whose calendar date equals the given day, in due-date order. */
export function getBillsOnCalendarDate<T extends BaseAlertInvoice>(
  invoices: T[],
  date: CalendarDate
): T[] {
  return invoices.filter((inv) => dueKey(inv) === date).sort(byDueDate);
}
