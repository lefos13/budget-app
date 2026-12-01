import {
  compareCalendarDates,
  monthCalendarDateBounds,
  toCalendarDateKey,
  type CalendarDate,
} from './calendar-date';

export interface ProjectionBillInput {
  type: string;
  amount: number;
  dueDate: Date | string;
  status: string;
  paidAt: Date | string | null;
  linkedExpenseDate: Date | string | null;
  /** Category the payment belongs to, for the per-category figures of the month summary. */
  categoryId?: string | null;
}

export interface ProjectionPlannedInput {
  amount: number;
  expectedDate: Date | string;
  status: string;
  /** Part of a pending expense already covered by its savings bucket (only that remainder is committed). */
  fundedAmount?: number;
  /** Category the expense belongs to, for the per-category figures of the month summary. */
  categoryId?: string | null;
}

export interface ProjectionSavingsInput {
  /** DEPOSIT total in the month: money moved from the budget into savings. */
  deposited: number;
  /** Contribution still to deposit this month. */
  savingsDue: number;
  /** General money explicitly used as extra budget this month. */
  boost: number;
}

export interface MonthProjectionInput {
  monthKey: string;
  monthlyBudget: number;
  spent: number;
  bills: ProjectionBillInput[];
  planned: ProjectionPlannedInput[];
  savings?: ProjectionSavingsInput;
  /** Month bonuses (outside money added to this month's budget). */
  bonus?: number;
}

export interface MonthProjection {
  budget: number;
  spent: number;
  savingsDeposited: number;
  savingsDue: number;
  boost: number;
  bonus: number;
  plannedPending: number;
  billsDue: number;
  subscriptionsDue: number;
  /** Subscriptions paid as of month end (they never create expenses, so they are counted here). */
  subscriptionsPaid: number;
  carryOver: number;
  carryOverBills: number;
  carryOverSubscriptions: number;
  /** Budget already used: spent + savingsDeposited + subscriptionsPaid. */
  used: number;
  /** Budget left before anything still due: budget + boost + bonus − used. */
  remaining: number;
  committedTotal: number;
  projectedRemaining: number;
  isOverBudget: boolean;
  overBy: number;
}

/** Calendar date key of a stored domain date, or null when empty/invalid. */
function toKey(val: Date | string | null | undefined): string | null {
  if (val === null || val === undefined || val === '') return null;
  try {
    return toCalendarDateKey(val);
  } catch {
    return null;
  }
}

const round2 = (x: number): number => Math.round(x * 100) / 100;

/**
 * How one bill occurrence counts against a month. This is the one place that decides whether an
 * occurrence is still to pay (inside the month or carried over from an earlier one) or already
 * settled, so the projection and the per-category figures cannot drift apart.
 *
 * A subscription uses `paidInMonth` (it never creates an expense); a bill's settled money is its
 * linked expense and is counted as `spent` instead.
 */
export interface BillMonthPosition {
  isSubscription: boolean;
  /** Unsettled amount the month still has to cover. */
  stillToPay: number;
  /** Part of `stillToPay` due inside the month. */
  dueInMonth: number;
  /** Part of `stillToPay` due before the month (unpaid carry-over). */
  carriedOver: number;
  /** Settled subscription amount charged to this month's budget. */
  paidInMonth: number;
}

export function billMonthPosition(
  bill: ProjectionBillInput,
  monthStart: CalendarDate,
  monthEnd: CalendarDate
): BillMonthPosition {
  const none: BillMonthPosition = {
    isSubscription: bill.type === 'SUBSCRIPTION',
    stillToPay: 0,
    dueInMonth: 0,
    carriedOver: 0,
    paidInMonth: 0,
  };
  const dueKey = toKey(bill.dueDate);
  if (dueKey === null || compareCalendarDates(dueKey, monthEnd) > 0) {
    return none;
  }
  const inMonth = compareCalendarDates(dueKey, monthStart) >= 0;

  if (bill.type === 'SUBSCRIPTION') {
    const paidAtKey = toKey(bill.paidAt);
    const isUnpaidAsOfE = bill.status !== 'PAID' || (paidAtKey !== null && compareCalendarDates(paidAtKey, monthEnd) > 0);
    if (inMonth) {
      if (isUnpaidAsOfE) return { ...none, stillToPay: bill.amount, dueInMonth: bill.amount };
      return { ...none, paidInMonth: bill.amount };
    }
    if (isUnpaidAsOfE) {
      return { ...none, stillToPay: bill.amount, carriedOver: bill.amount };
    }
    // Paid late: the money uses the budget of the month it was paid in.
    if (paidAtKey !== null && compareCalendarDates(paidAtKey, monthStart) >= 0) {
      return { ...none, paidInMonth: bill.amount };
    }
    return none;
  }

  // One-off bill: settled as of the month end when its linked expense or paid date is inside it.
  const linkedExpenseKey = toKey(bill.linkedExpenseDate);
  let isPaidAsOfE = false;
  if (linkedExpenseKey !== null) {
    isPaidAsOfE = compareCalendarDates(linkedExpenseKey, monthEnd) <= 0;
  } else if (bill.status === 'PAID') {
    const paidAtKey = toKey(bill.paidAt);
    isPaidAsOfE = paidAtKey === null || compareCalendarDates(paidAtKey, monthEnd) <= 0;
  }
  if (isPaidAsOfE) return none;
  if (inMonth) return { ...none, stillToPay: bill.amount, dueInMonth: bill.amount };
  return { ...none, stillToPay: bill.amount, carriedOver: bill.amount };
}

/**
 * Computes projected remaining budget for a given month key.
 *
 * used = spent + savingsDeposited + subscriptionsPaid
 * remaining = B + boost + bonus − used
 * committedTotal = plannedPending + savingsDue + billsDue + subscriptionsDue + carryOver
 * projectedRemaining = remaining − committedTotal (the month's "free to spend")
 * overBy = Math.max(0, -projectedRemaining)
 */
export function computeMonthProjection(input: MonthProjectionInput): MonthProjection {
  const { start, end } = monthCalendarDateBounds(input.monthKey);

  let plannedPending = 0;
  for (const item of input.planned ?? []) {
    if (item.status === 'PENDING') {
      const expectedKey = toKey(item.expectedDate);
      if (expectedKey !== null && compareCalendarDates(expectedKey, start) >= 0 && compareCalendarDates(expectedKey, end) <= 0) {
        plannedPending += Math.max(0, item.amount - (item.fundedAmount ?? 0));
      }
    }
  }

  let billsDue = 0;
  let subscriptionsDue = 0;
  let subscriptionsPaid = 0;
  let carryOverBills = 0;
  let carryOverSubscriptions = 0;

  for (const bill of input.bills ?? []) {
    const position = billMonthPosition(bill, start, end);
    if (position.isSubscription) {
      subscriptionsDue += position.dueInMonth;
      carryOverSubscriptions += position.carriedOver;
      subscriptionsPaid += position.paidInMonth;
    } else {
      billsDue += position.dueInMonth;
      carryOverBills += position.carriedOver;
    }
  }

  const budget = round2(input.monthlyBudget ?? 0);
  const spent = round2(input.spent ?? 0);
  const savingsDeposited = round2(input.savings?.deposited ?? 0);
  const savingsDue = round2(input.savings?.savingsDue ?? 0);
  const boost = round2(input.savings?.boost ?? 0);
  const bonus = round2(input.bonus ?? 0);
  const rPlannedPending = round2(plannedPending);
  const rBillsDue = round2(billsDue);
  const rSubscriptionsDue = round2(subscriptionsDue);
  const rSubscriptionsPaid = round2(subscriptionsPaid);
  const rCarryOverBills = round2(carryOverBills);
  const rCarryOverSubscriptions = round2(carryOverSubscriptions);
  const carryOver = round2(rCarryOverBills + rCarryOverSubscriptions);
  const committedTotal = round2(rPlannedPending + savingsDue + rBillsDue + rSubscriptionsDue + carryOver);
  const used = round2(spent + savingsDeposited + rSubscriptionsPaid);
  const remaining = round2(budget + boost + bonus - used);
  let projectedRemaining = round2(remaining - committedTotal);
  if (projectedRemaining === 0) {
    projectedRemaining = 0;
  }
  const isOverBudget = projectedRemaining < 0;
  const overBy = isOverBudget ? round2(-projectedRemaining) : 0;

  return {
    budget,
    spent,
    savingsDeposited,
    savingsDue,
    boost,
    bonus,
    plannedPending: rPlannedPending,
    billsDue: rBillsDue,
    subscriptionsDue: rSubscriptionsDue,
    subscriptionsPaid: rSubscriptionsPaid,
    carryOver,
    carryOverBills: rCarryOverBills,
    carryOverSubscriptions: rCarryOverSubscriptions,
    used,
    remaining,
    committedTotal,
    projectedRemaining,
    isOverBudget,
    overBy,
  };
}
