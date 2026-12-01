import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { MEMBER_USER_SELECT, SAFE_USER_SELECT } from '@/lib/safe-user';
import { encodeActivityDetails } from '@/lib/activity-log';
import { isValidMonthKey } from '@/lib/month';
import { monthlyEquivalent, pickSeriesOccurrences } from '@/lib/recurrence';
import { computeMonthSummary } from '@/lib/month-summary';
import { computeSavingsMonth } from '@/lib/savings';
import { loadSavingsInputs } from '@/lib/savings-server';
import { loadUpcomingPayments } from '@/lib/payments-server';
import { sumBonusForMonth } from '@/lib/month-bonus';
import {
  addDaysToCalendarDateKey,
  calendarDateKeyToUtcDate,
  displayInvoiceStatus,
  isCalendarDateInMonth,
  isCalendarDateOverdue,
  isValidCalendarDateKey,
  monthCalendarDateBounds,
  todayCalendarDateKey,
  type CalendarDate,
} from '@/lib/calendar-date';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const user = await getCurrentUser(req);

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const wallet = await prisma.wallet.findUnique({
      where: { id },
      include: {
        members: {
          include: {
            user: { select: MEMBER_USER_SELECT },
          },
        },
        categories: true,
        invites: {
          orderBy: { createdAt: 'desc' },
        },
        activityLogs: {
          take: 10,
          orderBy: { timestamp: 'desc' },
          include: {
            user: { select: SAFE_USER_SELECT },
          },
        },
      },
    });

    if (!wallet) {
      return NextResponse.json({ error: 'Wallet not found' }, { status: 404 });
    }

    // Only members may read a shared budget; everybody else gets the same 403 as an unknown id.
    const membership = wallet.members.find((m) => m.userId === user.id);
    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    const userRole = membership.role;

    // Effective month and calendar-date window. "Today" comes from the client (the user's timezone),
    // falling back to the household timezone; the server clock never decides the day.
    const { searchParams } = new URL(req.url);
    const monthParam = searchParams.get('month');
    const todayParam = searchParams.get('today');
    const today: CalendarDate = isValidCalendarDateKey(todayParam) ? todayParam : todayCalendarDateKey();
    const effectiveMonth = monthParam && isValidMonthKey(monthParam) ? monthParam : today.slice(0, 7);
    const { start: monthStartKey, end: monthEndKey } = monthCalendarDateBounds(effectiveMonth);
    // Query one day either side and filter by calendar date, so a legacy local-midnight row at a month
    // boundary still lands in the month the user picked.
    const windowStart = new Date(calendarDateKeyToUtcDate(monthStartKey)!.getTime() - 86_400_000);
    const windowEnd = new Date(
      calendarDateKeyToUtcDate(addDaysToCalendarDateKey(monthEndKey, 1))!.getTime() + 86_400_000
    );

    // Fetch this month's expenses (variable expenses + one-off paid bills)
    // Subscriptions NEVER create Expense records and do not pollute this query.
    const expensesInWindow = await prisma.expense.findMany({
      where: {
        walletId: id,
        date: {
          gte: windowStart,
          lte: windowEnd,
        },
      },
      include: {
        category: true,
        user: { select: SAFE_USER_SELECT },
        plannedSource: { select: { id: true } },
      },
      orderBy: { date: 'desc' },
    });
    const expenses = expensesInWindow.filter((exp) => isCalendarDateInMonth(exp.date, effectiveMonth));

    // Invoices/Bills
    const invoices = await prisma.invoiceBill.findMany({
      where: { walletId: id },
      include: {
        category: true,
        paidByUser: { select: SAFE_USER_SELECT },
      },
      orderBy: { dueDate: 'asc' },
    });

    // Stored status is returned as-is; `overdue` is the one date rule.
    const updatedInvoices = invoices.map((inv) => ({
      ...inv,
      overdue: isCalendarDateOverdue(inv.dueDate, today, inv.status === 'PAID'),
    }));

    // The one upcoming-payments model behind the bell badge and the Payments screen: all unsettled
    // bills, subscriptions and pending one-off planned expenses of this shared budget.
    const upcomingPayments = await loadUpcomingPayments(prisma, id, {
      monthKey: effectiveMonth,
      today,
      invoices: updatedInvoices,
    });

    // Derived from the one date rule; stored OVERDUE is never read for display.
    const pendingCount = updatedInvoices.filter((i) => displayInvoiceStatus(i, today) !== 'PAID').length;
    const overdueCount = updatedInvoices.filter((i) => displayInvoiceStatus(i, today) === 'OVERDUE').length;
    const paidCount = updatedInvoices.filter((i) => displayInvoiceStatus(i, today) === 'PAID').length;

    // Subscriptions summary metrics: one occurrence per series (paying rolls a subscription forward into a new row)
    const subscriptions = pickSeriesOccurrences(
      updatedInvoices.filter((i) => i.type === 'SUBSCRIPTION'),
      monthStartKey,
      monthEndKey
    );
    const bills = updatedInvoices.filter((i) => i.type !== 'SUBSCRIPTION');

    const monthlySubscriptionsTotal = subscriptions.reduce(
      (sum, s) => sum + monthlyEquivalent(s.amount, s.recurrenceInterval),
      0
    );

    const plannedInWindow = await prisma.plannedExpense.findMany({
      where: {
        walletId: id,
        OR: [
          {
            expectedDate: {
              gte: windowStart,
              lte: windowEnd,
            },
          },
          {
            savingsBucketId: { not: null },
            status: 'PENDING',
          },
        ],
      },
      include: {
        category: true,
        savingsBucket: { select: { id: true, name: true, color: true, status: true } },
      },
      orderBy: { expectedDate: 'asc' },
    });
    const plannedExpenses = plannedInWindow.filter(
      (pe) => isCalendarDateInMonth(pe.expectedDate, effectiveMonth) || (pe.savingsBucketId && pe.status === 'PENDING')
    );

    const linkedExpenses = await prisma.expense.findMany({
      where: {
        walletId: id,
        invoiceId: { not: null },
      },
      select: {
        invoiceId: true,
        date: true,
      },
    });

    const earliestExpenseDateByInvoiceId = new Map<string, Date>();
    for (const exp of linkedExpenses) {
      if (!exp.invoiceId) continue;
      const existing = earliestExpenseDateByInvoiceId.get(exp.invoiceId);
      if (!existing || exp.date < existing) {
        earliestExpenseDateByInvoiceId.set(exp.invoiceId, exp.date);
      }
    }

    const billInputs = invoices.map((inv) => ({
      type: inv.type,
      amount: inv.amount,
      dueDate: inv.dueDate,
      status: inv.status,
      paidAt: inv.paidAt,
      linkedExpenseDate: earliestExpenseDateByInvoiceId.get(inv.id) ?? null,
      categoryId: inv.categoryId,
    }));

    const { inputs: savingsInputs } = await loadSavingsInputs(prisma, id);
    const savingsMonth = computeSavingsMonth(savingsInputs, effectiveMonth, new Date());

    const bonuses = await prisma.monthBonus.findMany({
      where: { walletId: id, monthKey: effectiveMonth },
      include: { user: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });
    const bonusTotal = sumBonusForMonth(bonuses, effectiveMonth);

    const plannedInputs = plannedExpenses.map((pe) => ({
      amount: pe.amount,
      expectedDate: pe.expectedDate,
      status: pe.status,
      fundedAmount: savingsMonth.fundedByPlannedId[pe.id] ?? 0,
      categoryId: pe.categoryId,
    }));

    // The month summary is the one source of every money figure; its projection drives the breakdown.
    const summary = computeMonthSummary({
      monthKey: effectiveMonth,
      today: today,
      monthlyBudget: wallet.monthlyBudget,
      bills: billInputs,
      planned: plannedInputs,
      savings: {
        deposited: savingsMonth.deposited,
        savingsDue: savingsMonth.savingsDue,
        boost: savingsMonth.boost,
      },
      bonus: bonusTotal,
      categories: wallet.categories,
      expenses: expenses.map((exp) => ({
        amount: exp.amount,
        categoryId: exp.categoryId,
        savingsFundedAmount: exp.savingsFundedAmount,
        invoiceId: exp.invoiceId,
        plannedExpenseId: exp.plannedSource?.id ?? null,
      })),
    });
    const projection = summary.projection;
    const categoriesById = new Map(summary.categories.map((category) => [category.id, category]));
    const categorySpending = wallet.categories.map((cat) => {
      const figures = categoriesById.get(cat.id);
      return {
        ...cat,
        spent: figures?.spent ?? 0,
        stillDue: figures?.stillDue ?? 0,
        percentage: figures?.percentage ?? 0,
      };
    });

    const bonusItems = bonuses.map((b) => ({
      id: b.id,
      monthKey: b.monthKey,
      amount: b.amount,
      label: b.label,
      createdAt: b.createdAt,
      user: b.user,
    }));

    return NextResponse.json({
      wallet,
      bonuses: bonusItems,
      userRole,
      currentUser: user,
      month: effectiveMonth,
      today,
      monthExpenses: expenses,
      plannedExpenses,
      metrics: {
        monthlyBudget: wallet.monthlyBudget,
        totalSpentMonth: summary.spent,
        remainingBudget: Math.max(0, projection.remaining),
        savings: {
          deposited: savingsMonth.deposited,
          savingsDue: savingsMonth.savingsDue,
          boost: savingsMonth.boost,
        },
        bonus: bonusTotal,
        pendingCount,
        overdueCount,
        paidCount,
        subscriptionCount: subscriptions.length,
        monthlySubscriptionsTotal: Math.round(monthlySubscriptionsTotal * 100) / 100,
        pendingBillsCount: bills.filter((b) => displayInvoiceStatus(b, today) !== 'PAID').length,
        projection,
        /** One month summary: these figures are what every screen shows. */
        summary,
      },
      categories: categorySpending,
      recentExpenses: expenses.slice(0, 8),
      invoices: updatedInvoices,
      upcomingPayments,
    });
  } catch (error) {
    console.error('Error fetching wallet details:', error);
    return NextResponse.json({ error: 'Failed to fetch wallet' }, { status: 500 });
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const user = await getCurrentUser(req);

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: {
        walletId_userId: {
          walletId: id,
          userId: user.id,
        },
      },
    });

    if (!membership || membership.role !== 'OWNER') {
      return NextResponse.json({ error: 'Only the wallet owner can edit wallet settings' }, { status: 403 });
    }

    const body = await req.json();
    const { name, monthlyBudget, currency, color, icon } = body;

    const updated = await prisma.wallet.update({
      where: { id },
      data: {
        ...(name ? { name: name.trim() } : {}),
        ...(monthlyBudget !== undefined ? { monthlyBudget: parseFloat(monthlyBudget) } : {}),
        ...(currency ? { currency } : {}),
        ...(color ? { color } : {}),
        ...(icon ? { icon } : {}),
      },
    });

    await prisma.activityLog.create({
      data: {
        walletId: id,
        userId: user.id,
        action: 'WALLET_UPDATED',
        details: encodeActivityDetails('WALLET_UPDATED', {
          currency: updated.currency,
          budget: updated.monthlyBudget,
        }),
      },
    });

    return NextResponse.json({ wallet: updated });
  } catch (error) {
    console.error('Error updating wallet:', error);
    return NextResponse.json({ error: 'Failed to update wallet' }, { status: 500 });
  }
}
