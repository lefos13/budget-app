import {
  addDaysToCalendarDateKey,
  compareCalendarDates,
  isCalendarDateInMonth,
  monthCalendarDateBounds,
  toCalendarDateKey,
  type CalendarDate,
} from './calendar-date';
import { monthKeyOfCalendarDate } from './calendar-date';
import { monthlyEquivalent } from './recurrence';
import { isValidMonthKey, type MonthKey } from './month';

/**
 * The upcoming-payments read model.
 *
 * One shape for everything a household still has to pay: unsettled bills, subscriptions and pending
 * one-off planned expenses. It is the only source for "overdue" and "due soon" outside the shared
 * calendar-date rule: the bell badge, the Payments screen and the Month screen all read it, so a
 * payment can never be overdue on one screen and not on another.
 *
 * Domain dates are calendar dates ('YYYY-MM-DD'), compared through the shared helpers; the stored
 * OVERDUE/PENDING status is never read (only PAID/REALIZED settle a row).
 */

export type PaymentSource = 'BILL' | 'SUBSCRIPTION' | 'PLANNED';
export type RecurrenceInterval = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
export type PaymentsView = 'month' | 'overdue' | 'repeating';

/** The Payments screen's three filters, in order. */
export const PAYMENTS_VIEWS: readonly PaymentsView[] = ['month', 'overdue', 'repeating'];

/** "Due soon" is today through today + 7 days; overdue is handled by the shared date rule. */
export const DUE_SOON_WINDOW_DAYS = 7;

export function isPaymentsView(value: unknown): value is PaymentsView {
  return typeof value === 'string' && (PAYMENTS_VIEWS as readonly string[]).includes(value);
}

/** Old Payments surfaces and the filter their permanent redirect lands on. */
export const LEGACY_PAYMENT_VIEWS: Record<string, PaymentsView> = {
  '/alerts': 'overdue',
  '/recurring': 'repeating',
};

export interface PaymentCategory {
  id: string;
  name: string;
  color: string;
  icon: string;
}

export interface PaymentGoal {
  id: string;
  name: string;
  color: string;
  status: string;
}

export interface UpcomingPayment {
  /** Stable identity across screens: `${source.toLowerCase()}:${id}`. */
  key: string;
  source: PaymentSource;
  id: string;
  /** Series identity for repeating rows; null for one-off planned expenses. */
  seriesId: string | null;
  title: string;
  amount: number;
  category: PaymentCategory | null;
  /** Calendar due date ('YYYY-MM-DD'), never an instant. */
  dueDate: CalendarDate;
  /** How it repeats; null for one-off bills and planned expenses. */
  repeatInterval: RecurrenceInterval | null;
  /** Savings bucket (goal) linked to a planned expense; bills have no link. */
  goal: PaymentGoal | null;
  /** Invoice reference (invoice number); shown only in a payment's detail, never in lists. */
  reference: string | null;
  /** Greek DIAS payment reference (25-character ISO 11649 code), when the payment has one. */
  rfCode: string | null;
  overdue: boolean;
  /** Due today through today + 7 days, never true when overdue. */
  dueSoon: boolean;
  /** Due before the first day of the selected month and still unsettled. */
  carriedOver: boolean;
}

export interface UpcomingPaymentInvoiceInput {
  id: string;
  title: string;
  amount: number;
  type?: string | null;
  dueDate: Date | string;
  status: string;
  isRecurring?: boolean | null;
  recurrenceInterval?: string | null;
  seriesId?: string | null;
  category?: PaymentCategory | null;
  invoiceNumber?: string | null;
  rfCode?: string | null;
}

export interface UpcomingPaymentPlannedInput {
  id: string;
  title: string;
  amount: number;
  expectedDate: Date | string;
  status: string;
  category?: PaymentCategory | null;
  savingsBucketId?: string | null;
  savingsBucket?: PaymentGoal | null;
  rfCode?: string | null;
}

export interface UpcomingPaymentsSummary {
  /** Every unsettled occurrence, all months. */
  totalCount: number;
  /** Selected month plus carry-over (the "this month" filter). */
  monthCount: number;
  /** Strictly past due. */
  overdueCount: number;
  /** Due today through today + 7 days. */
  dueSoonCount: number;
  /** What the bell badge shows: overdue + due soon. */
  badgeCount: number;
  /** One occurrence per repeating series. */
  repeatingCount: number;
  monthTotal: number;
  overdueTotal: number;
  /** Monthly-normalised cost of every repeating series. */
  monthlyRepeatingCost: number;
}

export interface UpcomingPaymentsModel {
  monthKey: MonthKey;
  today: CalendarDate;
  /** Every unsettled occurrence, ordered by due date. */
  items: UpcomingPayment[];
  /** Selected month plus carry-over, ordered by due date. */
  monthItems: UpcomingPayment[];
  /** Overdue plus due soon, ordered by due date. */
  overdueItems: UpcomingPayment[];
  /** One occurrence per repeating series, ordered by due date. */
  repeatingItems: UpcomingPayment[];
  summary: UpcomingPaymentsSummary;
}

export interface UpcomingPaymentsInput {
  invoices: UpcomingPaymentInvoiceInput[];
  plannedExpenses: UpcomingPaymentPlannedInput[];
  monthKey: MonthKey;
  today: CalendarDate;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

function normaliseInterval(value: string | null | undefined): RecurrenceInterval | null {
  switch ((value ?? '').trim().toUpperCase()) {
    case 'WEEKLY':
      return 'WEEKLY';
    case 'MONTHLY':
      return 'MONTHLY';
    case 'QUARTERLY':
      return 'QUARTERLY';
    case 'YEARLY':
      return 'YEARLY';
    default:
      return null;
  }
}

/** A subscription always repeats (monthly by default); a bill only when it was saved as recurring. */
function repeatIntervalOf(invoice: UpcomingPaymentInvoiceInput): RecurrenceInterval | null {
  if (invoice.type === 'SUBSCRIPTION') {
    return normaliseInterval(invoice.recurrenceInterval) ?? 'MONTHLY';
  }
  if (invoice.isRecurring && invoice.recurrenceInterval && invoice.recurrenceInterval !== 'NONE') {
    return normaliseInterval(invoice.recurrenceInterval);
  }
  return null;
}

function categoryOf(category: PaymentCategory | null | undefined): PaymentCategory | null {
  return category ? { id: category.id, name: category.name, color: category.color, icon: category.icon } : null;
}

function goalOf(planned: UpcomingPaymentPlannedInput): PaymentGoal | null {
  if (!planned.savingsBucket) return null;
  return {
    id: planned.savingsBucket.id,
    name: planned.savingsBucket.name,
    color: planned.savingsBucket.color,
    status: planned.savingsBucket.status,
  };
}

function byDueDate(a: UpcomingPayment, b: UpcomingPayment): number {
  const byDate = compareCalendarDates(a.dueDate, b.dueDate);
  if (byDate !== 0) return byDate;
  return a.title < b.title ? -1 : a.title > b.title ? 1 : 0;
}

/**
 * Keeps one occurrence per repeating series: the earliest unsettled one, which is what a household
 * pays next. Paying a repeating payment rolls it forward, so a series may have many stored rows.
 */
function collapseSeries(items: UpcomingPayment[]): UpcomingPayment[] {
  const bySeries = new Map<string, UpcomingPayment>();
  for (const item of items) {
    const series = item.seriesId ?? item.id;
    const existing = bySeries.get(series);
    if (!existing || compareCalendarDates(item.dueDate, existing.dueDate) < 0) {
      bySeries.set(series, item);
    }
  }
  return [...bySeries.values()].sort(byDueDate);
}

export function buildUpcomingPayments(input: UpcomingPaymentsInput): UpcomingPaymentsModel {
  const monthKey = isValidMonthKey(input.monthKey) ? input.monthKey : monthKeyOfCalendarDate(input.today);
  const today = input.today;
  const { start: monthStart } = monthCalendarDateBounds(monthKey);
  const dueSoonEnd = addDaysToCalendarDateKey(today, DUE_SOON_WINDOW_DAYS);

  const items: UpcomingPayment[] = [];

  for (const invoice of input.invoices) {
    if (invoice.status === 'PAID') continue;
    const dueDate = toCalendarDateKey(invoice.dueDate);
    const overdue = compareCalendarDates(dueDate, today) < 0;
    const dueSoon = !overdue && compareCalendarDates(dueDate, dueSoonEnd) <= 0;
    items.push({
      key: `${invoice.type === 'SUBSCRIPTION' ? 'subscription' : 'bill'}:${invoice.id}`,
      source: invoice.type === 'SUBSCRIPTION' ? 'SUBSCRIPTION' : 'BILL',
      id: invoice.id,
      seriesId: invoice.seriesId ?? null,
      title: invoice.title,
      amount: invoice.amount,
      category: categoryOf(invoice.category),
      dueDate,
      repeatInterval: repeatIntervalOf(invoice),
      goal: null,
      reference: invoice.invoiceNumber?.trim() || null,
      rfCode: invoice.rfCode?.trim() || null,
      overdue,
      dueSoon,
      carriedOver: compareCalendarDates(dueDate, monthStart) < 0,
    });
  }

  for (const planned of input.plannedExpenses) {
    if (planned.status !== 'PENDING') continue;
    const dueDate = toCalendarDateKey(planned.expectedDate);
    const overdue = compareCalendarDates(dueDate, today) < 0;
    const dueSoon = !overdue && compareCalendarDates(dueDate, dueSoonEnd) <= 0;
    items.push({
      key: `planned:${planned.id}`,
      source: 'PLANNED',
      id: planned.id,
      seriesId: null,
      title: planned.title,
      amount: planned.amount,
      category: categoryOf(planned.category),
      dueDate,
      repeatInterval: null,
      goal: goalOf(planned),
      reference: null,
      rfCode: planned.rfCode?.trim() || null,
      overdue,
      dueSoon,
      carriedOver: compareCalendarDates(dueDate, monthStart) < 0,
    });
  }

  items.sort(byDueDate);

  const monthItems = items.filter(
    (item) => item.carriedOver || isCalendarDateInMonth(item.dueDate, monthKey)
  );
  const overdueItems = items.filter((item) => item.overdue || item.dueSoon);
  const repeatingItems = collapseSeries(items.filter((item) => item.repeatInterval !== null));

  const summary: UpcomingPaymentsSummary = {
    totalCount: items.length,
    monthCount: monthItems.length,
    overdueCount: items.filter((item) => item.overdue).length,
    dueSoonCount: items.filter((item) => item.dueSoon).length,
    badgeCount: overdueItems.length,
    repeatingCount: repeatingItems.length,
    monthTotal: round2(monthItems.reduce((sum, item) => sum + item.amount, 0)),
    overdueTotal: round2(items.filter((item) => item.overdue).reduce((sum, item) => sum + item.amount, 0)),
    monthlyRepeatingCost: round2(
      repeatingItems.reduce(
        (sum, item) => sum + monthlyEquivalent(item.amount, item.repeatInterval),
        0
      )
    ),
  };

  return { monthKey, today, items, monthItems, overdueItems, repeatingItems, summary };
}

/** The Payments screen's filters. `overdue` is the bell's "needs action now" set (overdue + due soon). */
export function filterPaymentsByView(model: UpcomingPaymentsModel, view: PaymentsView): UpcomingPayment[] {
  switch (view) {
    case 'overdue':
      return model.overdueItems;
    case 'repeating':
      return model.repeatingItems;
    case 'month':
    default:
      return model.monthItems;
  }
}

export interface PaymentsBadge {
  /** Overdue + due soon: the number the bell shows. */
  count: number;
  countLabel: string;
  hasOverdue: boolean;
  overdueCount: number;
  dueSoonCount: number;
  color: 'rose' | 'amber';
  isVisible: boolean;
}

/** Pre-computed badge values for the sidebar, top bar, drawer and bottom nav. */
export function getPaymentsBadge(model: UpcomingPaymentsModel): PaymentsBadge {
  const count = model.summary.badgeCount;
  return {
    count,
    countLabel: count > 99 ? '99+' : String(count),
    hasOverdue: model.summary.overdueCount > 0,
    overdueCount: model.summary.overdueCount,
    dueSoonCount: model.summary.dueSoonCount,
    color: model.summary.overdueCount > 0 ? 'rose' : 'amber',
    isVisible: count > 0,
  };
}

/** Query-string view for links and redirects, defaulting to the month filter. */
export function paymentsViewFromQuery(value: string | null | undefined): PaymentsView {
  return isPaymentsView(value) ? value : 'month';
}
