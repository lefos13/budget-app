import {
  addDaysToCalendarDateKey,
  compareCalendarDates,
  daysBetweenCalendarDates,
  isCalendarDateInMonth,
  monthCalendarDateBounds,
  type CalendarDate,
} from './calendar-date';
import type { MonthKey } from './month';
import type { UpcomingPayment, UpcomingPaymentsModel } from './upcoming-payments';

/** How the Payments screen shows its items: the filtered list or the month calendar. */
export type PaymentsDisplay = 'list' | 'calendar';

/** Where `/calendar` lands (permanent redirect in next.config.ts). */
export const PAYMENTS_CALENDAR_HREF = '/payments?display=calendar';

export function paymentsDisplayFromQuery(value: string | null | undefined): PaymentsDisplay {
  return value === 'calendar' ? 'calendar' : 'list';
}

export interface PaymentsCalendarDay {
  date: CalendarDate;
  /** False for the leading/trailing days that fill the first and last week. */
  inMonth: boolean;
  isToday: boolean;
  /** Unsettled payments due that day, in read-model order. Empty outside the month. */
  payments: UpcomingPayment[];
  total: number;
  hasOverdue: boolean;
}

export interface PaymentsCalendar {
  /** Monday-first weeks of 7 days covering the whole month. */
  weeks: PaymentsCalendarDay[][];
  daysWithPayments: number;
  /** The day whose list opens first: today in the current month, else the first day with payments. */
  defaultDay: CalendarDate | null;
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** 0 = Monday … 6 = Sunday. 2024-01-01 was a Monday; day differences stay in calendar dates. */
function mondayIndex(date: CalendarDate): number {
  return ((daysBetweenCalendarDates(date, '2024-01-01') % 7) + 7) % 7;
}

/*
 * The month grid of the Payments calendar, built only from the upcoming-payments read model, so a
 * payment sits on the same day (and is overdue by the same rule) as in the list. Carry-over from
 * earlier months stays on its own day; the list's "this month" filter is where it shows.
 */
export function buildPaymentsCalendar(model: UpcomingPaymentsModel, monthKey: MonthKey): PaymentsCalendar {
  const { start, end } = monthCalendarDateBounds(monthKey);
  const byDay = new Map<CalendarDate, UpcomingPayment[]>();
  for (const payment of model.items) {
    if (!isCalendarDateInMonth(payment.dueDate, monthKey)) continue;
    const list = byDay.get(payment.dueDate) ?? [];
    list.push(payment);
    byDay.set(payment.dueDate, list);
  }

  const gridStart = addDaysToCalendarDateKey(start, -mondayIndex(start));
  const gridEnd = addDaysToCalendarDateKey(end, 6 - mondayIndex(end));

  const weeks: PaymentsCalendarDay[][] = [];
  for (let date = gridStart; compareCalendarDates(date, gridEnd) <= 0; date = addDaysToCalendarDateKey(date, 1)) {
    if (mondayIndex(date) === 0) weeks.push([]);
    const payments = byDay.get(date) ?? [];
    weeks[weeks.length - 1].push({
      date,
      inMonth: isCalendarDateInMonth(date, monthKey),
      isToday: date === model.today,
      payments,
      total: round2(payments.reduce((sum, p) => sum + p.amount, 0)),
      hasOverdue: payments.some((p) => p.overdue),
    });
  }

  const firstWithPayments = [...byDay.keys()].sort(compareCalendarDates)[0] ?? null;
  return {
    weeks,
    daysWithPayments: byDay.size,
    defaultDay: isCalendarDateInMonth(model.today, monthKey) ? model.today : firstWithPayments,
  };
}
