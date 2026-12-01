import { format, type Locale } from 'date-fns';
import { formatMonthKey, isValidMonthKey, type MonthKey } from './month';

/**
 * The one calendar-date rule.
 *
 * Domain dates (bill due dates, planned-expense dates, expense dates, paid dates) are calendar
 * dates: a day without a time of day. They are stored at UTC midnight and are read, grouped and
 * compared only through this module. Legacy rows written at a local midnight are read in Europe/
 * Athens, so they still mean the day the user picked. No screen may slice an ISO string or read
 * `getUTC*` on a domain date.
 *
 * "Today" is the calendar date in the user's timezone (`getUserTimeZone`), never the server clock.
 * Overdue = due calendar date before today and not settled; the stored OVERDUE/PENDING status is
 * never read for display (PAID still counts as settled).
 */

export type CalendarDate = string; // 'YYYY-MM-DD'

/** Canonical household timezone; the fallback for "today" and the reference for date normalisation. */
export const APP_TIME_ZONE = 'Europe/Athens';

const CALENDAR_DATE_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

function keyFromParts(year: number, monthIndex: number, day: number): CalendarDate {
  return `${String(year).padStart(4, '0')}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function partsFromKey(key: string): { year: number; monthIndex: number; day: number } | null {
  const match = CALENDAR_DATE_REGEX.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (monthIndex < 0 || monthIndex > 11 || day < 1 || day > daysInMonth(year, monthIndex)) {
    return null;
  }
  return { year, monthIndex, day };
}

/** Strictly validates a 'YYYY-MM-DD' key, rejecting impossible days such as 2026-02-30. */
export function isValidCalendarDateKey(value: unknown): value is CalendarDate {
  return typeof value === 'string' && partsFromKey(value) !== null;
}

/** The timezone used for "today": the browser/process timezone, falling back to the household one. */
export function getUserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || APP_TIME_ZONE;
  } catch {
    return APP_TIME_ZONE;
  }
}

/** Reads an instant as a calendar date in `timeZone` (default Europe/Athens). */
function instantToCalendarDateKey(date: Date, timeZone: string): CalendarDate {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return keyFromParts(value('year'), value('month') - 1, value('day'));
}

/**
 * Reads any stored domain date as its calendar date. A plain 'YYYY-MM-DD' key passes through;
 * a Date or ISO instant is read in Europe/Athens, which is the same day for a UTC-midnight value
 * and the intended day for a legacy local-midnight one.
 */
export function toCalendarDateKey(value: Date | string, timeZone: string = APP_TIME_ZONE): CalendarDate {
  if (typeof value === 'string' && isValidCalendarDateKey(value)) {
    return value;
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid domain date: ${String(value)}`);
  }
  return instantToCalendarDateKey(date, timeZone);
}

/** The stored form of a domain date: UTC midnight of its calendar date. */
export function toCalendarDate(value: Date | string): Date {
  return calendarDateKeyToUtcDate(toCalendarDateKey(value))!;
}

/** Builds the stored form (UTC midnight) from a valid key, or null for an invalid one. */
export function calendarDateKeyToUtcDate(key: string): Date | null {
  const parts = partsFromKey(key);
  if (!parts) return null;
  return new Date(Date.UTC(parts.year, parts.monthIndex, parts.day));
}

/** Builds a key from a year and 0-indexed month/day, without touching the process timezone. */
export function calendarDateKeyFromParts(year: number, monthIndex: number, day: number): CalendarDate {
  return keyFromParts(year, monthIndex, day);
}

/** Number of days in a calendar month (0-indexed month), leap years included. */
export function daysInCalendarMonth(year: number, monthIndex: number): number {
  return daysInMonth(year, monthIndex);
}

/** Year, 0-indexed month and day of a domain date. */
export function calendarDateParts(value: Date | string): { year: number; monthIndex: number; day: number } {
  return partsFromKey(toCalendarDateKey(value))!;
}

/** "Today" as a calendar date in the given timezone (default Europe/Athens). */
export function todayCalendarDateKey(
  now: Date = new Date(),
  timeZone: string = APP_TIME_ZONE
): CalendarDate {
  return instantToCalendarDateKey(now, timeZone);
}

/** "Today" as a calendar date in the user's own timezone. */
export function userTodayCalendarDateKey(now: Date = new Date()): CalendarDate {
  return todayCalendarDateKey(now, getUserTimeZone());
}

/** Ordering for calendar dates: negative when a < b, 0 when equal, positive when a > b. */
export function compareCalendarDates(a: CalendarDate, b: CalendarDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Whole days from `from` to `to` (to − from), unaffected by DST. */
export function daysBetweenCalendarDates(to: CalendarDate, from: CalendarDate): number {
  const toDate = calendarDateKeyToUtcDate(to);
  const fromDate = calendarDateKeyToUtcDate(from);
  if (!toDate || !fromDate) {
    throw new RangeError(`Invalid calendar date range: ${from} → ${to}`);
  }
  return Math.round((toDate.getTime() - fromDate.getTime()) / 86_400_000);
}

export function addDaysToCalendarDateKey(key: CalendarDate, days: number): CalendarDate {
  const date = calendarDateKeyToUtcDate(key);
  if (!date) {
    throw new RangeError(`Invalid calendar date: ${key}`);
  }
  date.setUTCDate(date.getUTCDate() + days);
  return toCalendarDateKey(date);
}

/** Month membership and boundaries for calendar dates ('YYYY-MM'). */
export function monthKeyOfCalendarDate(value: Date | string): MonthKey {
  return toCalendarDateKey(value).slice(0, 7);
}

export function isCalendarDateInMonth(value: Date | string, monthKey: MonthKey): boolean {
  return monthKeyOfCalendarDate(value) === monthKey;
}

export function monthCalendarDateBounds(monthKey: MonthKey): { start: CalendarDate; end: CalendarDate } {
  const key = isValidMonthKey(monthKey) ? monthKey : monthKeyOfCalendarDate(new Date());
  const year = Number(key.slice(0, 4));
  const monthIndex = Number(key.slice(5, 7)) - 1;
  return {
    start: keyFromParts(year, monthIndex, 1),
    end: keyFromParts(year, monthIndex, daysInMonth(year, monthIndex)),
  };
}

export function monthKeyFromYearMonth(year: number, monthIndex: number): MonthKey {
  return formatMonthKey(year, monthIndex);
}

/**
 * The one overdue rule. `status` only matters for its PAID value (settled); a stored OVERDUE or
 * PENDING value is never read, so a bill due today can never be shown as overdue.
 */
export function isCalendarDateOverdue(
  dueDate: Date | string,
  today: CalendarDate = userTodayCalendarDateKey(),
  settled = false
): boolean {
  if (settled) return false;
  return compareCalendarDates(toCalendarDateKey(dueDate), today) < 0;
}

/** Display status derived from the date rule; stored status is only trusted for PAID. */
export function displayInvoiceStatus(
  invoice: { dueDate: Date | string; status: string },
  today: CalendarDate = userTodayCalendarDateKey()
): 'PAID' | 'OVERDUE' | 'PENDING' {
  if (invoice.status === 'PAID') return 'PAID';
  return isCalendarDateOverdue(invoice.dueDate, today) ? 'OVERDUE' : 'PENDING';
}

/**
 * The date of the expense that settles a bill or subscription: the day it was paid, except when it
 * was paid before its due month, where it belongs to that month (the month that budgeted it).
 * `deploy/backfill-subscription-expenses.mjs` mirrors this rule in plain Node for the release;
 * keep the two in step.
 */
export function settledExpenseDate(dueDate: Date | string, paidAt: Date | string): Date {
  const dueMonthStartKey = monthCalendarDateBounds(monthKeyOfCalendarDate(dueDate)).start;
  const paidAtKey = toCalendarDateKey(paidAt);
  return compareCalendarDates(paidAtKey, dueMonthStartKey) < 0
    ? calendarDateKeyToUtcDate(dueMonthStartKey)!
    : toCalendarDate(paidAt);
}

/** Parses a user-entered 'YYYY-MM-DD' (or an instant) and returns the stored UTC-midnight date. */
export function parseCalendarDateInput(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    // A date-only input must be a real day: reject 2026-02-31 instead of letting Date roll it over.
    return isValidCalendarDateKey(trimmed) ? calendarDateKeyToUtcDate(trimmed) : null;
  }
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return null;
  return toCalendarDate(date);
}

/**
 * Calendar date as a real local Date at midday, for `date-fns` formatting and month grids.
 * Midday keeps the formatting side of every timezone inside the intended calendar day.
 */
export function calendarDateToLocalDate(value: Date | string): Date {
  const parts = partsFromKey(toCalendarDateKey(value))!;
  return new Date(parts.year, parts.monthIndex, parts.day, 12, 0, 0, 0);
}

/** Formats a domain date for display without letting the process timezone move the day. */
export function formatCalendarDate(
  value: Date | string,
  pattern: string = 'MMM d, yyyy',
  locale?: Locale
): string {
  return format(calendarDateToLocalDate(value), pattern, locale ? { locale } : undefined);
}

/** iCalendar (RFC 5545) all-day value from a calendar date, e.g. 20261201. */
export function formatCalendarDateValue(value: Date | string): string {
  return toCalendarDateKey(value).replace(/-/g, '');
}
