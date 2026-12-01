import {
  calendarDateParts,
  daysInCalendarMonth,
  monthCalendarDateBounds,
  monthKeyOfCalendarDate,
  type CalendarDate,
} from './calendar-date';
import { compareMonthKeys, isValidMonthKey, type MonthKey } from './month';
import {
  billMonthPosition,
  computeMonthProjection,
  type MonthProjection,
  type MonthProjectionInput,
} from './month-projection';

/**
 * The month summary: one month's money in the few figures the household needs.
 *
 * It extends the month projection (which keeps the line-by-line breakdown) and adds the per-category
 * figures and the pace verdict. Every figure the Overview, the category cards and the wallet switcher
 * show comes from here, so no screen can arrive at a different number.
 *
 * "Free to spend" is `projection.projectedRemaining`, unclamped: an over-budget month shows a
 * negative amount instead of pretending the household still has €0 to spend.
 */

/** One category as the category cards read it. */
export interface MonthSummaryCategory {
  id: string;
  name: string;
  color: string;
  icon: string;
  /** 0 when the category has no limit. */
  monthlyLimit: number;
  /** Net expense money spent in the category this month. */
  spent: number;
  /** Upcoming payments in this category still to settle (including ones carried from earlier months). */
  stillDue: number;
  /** Whole-percent share of the limit spent or still due; above 100 when over the limit. */
  percentage: number;
}

/** No verdict before this day of the month: the first days say nothing about pace. */
export const PACE_FIRST_VERDICT_DAY = 5;

export type PaceVerdict = 'none' | 'onPace' | 'ahead' | 'over';

export interface MonthPaceSummary {
  /**
   * onPace: everyday spending within the share of the everyday allowance for the days passed;
   * ahead: spending faster than that share; over: everyday spending above the whole month's allowance.
   */
  verdict: PaceVerdict;
  /** Why there is no verdict, or null when there is one. */
  reason: 'beforeFirstVerdictDay' | 'forecast' | null;
  /** Expenses not created by settling an upcoming payment (the only spending pace compares). */
  everydaySpent: number;
  /** The month's money left for everyday spending once every payment and goal amount is covered. */
  everydayAllowance: number;
  /** `everydayAllowance` spread over the days passed. */
  allowanceToDate: number;
  daysPassed: number;
  daysInMonth: number;
}

export interface MonthSummary {
  monthKey: MonthKey;
  /** The client's "today" the summary was computed for. */
  asOf: CalendarDate;
  isCurrentMonth: boolean;
  /** A later month: every figure is a forecast. */
  isForecast: boolean;
  /** Unclamped free to spend: "Μπορείτε να ξοδέψετε ακόμα". */
  freeToSpend: number;
  /** Money still to pay this month (bills, subscriptions, planned expenses, savings contributions, carry-over). */
  stillToPay: number;
  /** Net expense money spent this month. */
  spent: number;
  /** Money moved into savings this month. */
  saved: number;
  /** Free to spend spread over the days left in the month; null once the month is over. */
  dailyFreeToSpend: number | null;
  /** used ÷ effective budget, as a whole percentage, for the budget bar. */
  percentUsed: number;
  categories: MonthSummaryCategory[];
  pace: MonthPaceSummary;
  projection: MonthProjection;
}

export interface MonthSummaryCategoryInput {
  id: string;
  name: string;
  color: string;
  icon: string;
  monthlyLimit?: number | null;
}

export interface MonthSummaryExpenseInput {
  amount: number;
  categoryId?: string | null;
  /** Part already paid from a savings bucket: budgeted at deposit time, so it does not count again. */
  savingsFundedAmount?: number;
  /** Set when settling a bill or subscription created this row. */
  invoiceId?: string | null;
  /** Set when realizing a planned expense created this row. */
  plannedExpenseId?: string | null;
}

export interface MonthSummaryInput extends Omit<MonthProjectionInput, 'spent'> {
  /** The client's calendar date; the server clock never decides the day. */
  today: CalendarDate;
  categories?: readonly MonthSummaryCategoryInput[];
  /** The month's expenses; `spent` is computed from them so it cannot disagree with the pace. */
  expenses?: readonly MonthSummaryExpenseInput[];
}

const round2 = (x: number): number => Math.round(x * 100) / 100;

/** Net expense money: the part covered by savings was budgeted when it was deposited. */
function netAmount(expense: MonthSummaryExpenseInput): number {
  return Math.max(0, expense.amount - (expense.savingsFundedAmount ?? 0));
}

function isEverydayExpense(expense: MonthSummaryExpenseInput): boolean {
  return !expense.invoiceId && !expense.plannedExpenseId;
}

/** Days passed in the month as of `today`, and how many are left (at least one, for a daily figure). */
function monthProgress(monthKey: MonthKey, today: CalendarDate) {
  const key = isValidMonthKey(monthKey) ? monthKey : monthKeyOfCalendarDate(today);
  const { year, monthIndex } = calendarDateParts(`${key}-01`);
  const daysInMonth = daysInCalendarMonth(year, monthIndex);
  const todayMonth = monthKeyOfCalendarDate(today);
  const comparison = compareMonthKeys(key, todayMonth);
  const daysPassed =
    comparison > 0 ? 0 : comparison < 0 ? daysInMonth : calendarDateParts(today).day;
  return { daysInMonth, daysPassed, daysRemaining: Math.max(1, daysInMonth - daysPassed) };
}

/**
 * The pace verdict compares everyday spending with the share of the everyday allowance for the days
 * passed. Rent settled on the 1st is not everyday spending, so it can never turn the month red, and
 * before day 5 there is no verdict at all. A later month is a forecast, so it has none either.
 */
function computePace(
  monthKey: MonthKey,
  today: CalendarDate,
  projection: MonthProjection,
  everydaySpent: number
): MonthPaceSummary {
  const { daysInMonth, daysPassed } = monthProgress(monthKey, today);
  const everydayAllowance = round2(projection.projectedRemaining + everydaySpent);
  const base = { everydaySpent, everydayAllowance, daysPassed, daysInMonth };

  if (compareMonthKeys(monthKey, monthKeyOfCalendarDate(today)) > 0) {
    return { ...base, verdict: 'none', reason: 'forecast', allowanceToDate: 0 };
  }
  if (daysPassed < PACE_FIRST_VERDICT_DAY) {
    return { ...base, verdict: 'none', reason: 'beforeFirstVerdictDay', allowanceToDate: 0 };
  }

  const allowanceToDate = round2((everydayAllowance * daysPassed) / daysInMonth);
  const verdict: PaceVerdict =
    everydaySpent > everydayAllowance ? 'over' : everydaySpent > allowanceToDate ? 'ahead' : 'onPace';
  return { ...base, verdict, reason: null, allowanceToDate };
}

export function computeMonthSummary(input: MonthSummaryInput): MonthSummary {
  const expenses = input.expenses ?? [];
  const bills = input.bills ?? [];
  const planned = input.planned ?? [];
  const { start, end } = monthCalendarDateBounds(input.monthKey);

  const spent = round2(expenses.reduce((sum, expense) => sum + netAmount(expense), 0));
  const everydaySpent = round2(
    expenses.filter(isEverydayExpense).reduce((sum, expense) => sum + netAmount(expense), 0)
  );

  const projection = computeMonthProjection({
    monthKey: input.monthKey,
    monthlyBudget: input.monthlyBudget,
    spent,
    bills,
    planned,
    savings: input.savings,
    bonus: input.bonus,
  });

  const categories: MonthSummaryCategory[] = (input.categories ?? []).map((category) => ({
    id: category.id,
    name: category.name,
    color: category.color,
    icon: category.icon,
    monthlyLimit: category.monthlyLimit ?? 0,
    spent: 0,
    stillDue: 0,
    percentage: 0,
  }));
  const byId = new Map(categories.map((category) => [category.id, category]));

  for (const expense of expenses) {
    const category = expense.categoryId ? byId.get(expense.categoryId) : undefined;
    if (category) category.spent += netAmount(expense);
  }
  for (const bill of bills) {
    const category = bill.categoryId ? byId.get(bill.categoryId) : undefined;
    if (!category) continue;
    category.stillDue += billMonthPosition(bill, start, end).stillToPay;
  }
  for (const expense of planned) {
    if (expense.status !== 'PENDING') continue;
    const category = expense.categoryId ? byId.get(expense.categoryId) : undefined;
    if (!category) continue;
    const expectedKey = monthKeyOfCalendarDate(expense.expectedDate);
    if (compareMonthKeys(expectedKey, input.monthKey) !== 0) continue;
    category.stillDue += Math.max(0, expense.amount - (expense.fundedAmount ?? 0));
  }
  for (const category of categories) {
    category.spent = round2(category.spent);
    category.stillDue = round2(category.stillDue);
    category.percentage =
      category.monthlyLimit > 0
        ? Math.round(((category.spent + category.stillDue) / category.monthlyLimit) * 100)
        : 0;
  }

  const effectiveBudget = round2(projection.budget + projection.boost + projection.bonus);
  const percentUsed = effectiveBudget > 0 ? Math.round((projection.used / effectiveBudget) * 100) : 0;
  const { daysRemaining } = monthProgress(input.monthKey, input.today);
  const thisMonth = monthKeyOfCalendarDate(input.today);
  const isPastMonth = compareMonthKeys(input.monthKey, thisMonth) < 0;

  return {
    monthKey: input.monthKey,
    asOf: input.today,
    isCurrentMonth: compareMonthKeys(input.monthKey, thisMonth) === 0,
    isForecast: compareMonthKeys(input.monthKey, thisMonth) > 0,
    freeToSpend: projection.projectedRemaining,
    stillToPay: projection.committedTotal,
    spent: projection.spent,
    saved: projection.savingsDeposited,
    // A month that is over cannot spread money over its remaining days: no per-day figure.
    dailyFreeToSpend: isPastMonth ? null : round2(projection.projectedRemaining / daysRemaining),
    percentUsed,
    categories,
    pace: computePace(input.monthKey, input.today, projection, everydaySpent),
    projection,
  };
}
