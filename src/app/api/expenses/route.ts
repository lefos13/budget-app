import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { encodeActivityDetails } from '@/lib/activity-log';
import { SAFE_USER_SELECT } from '@/lib/safe-user';
import { Prisma } from '@prisma/client';
import { isValidMonthKey } from '@/lib/month';
import {
  addDaysToCalendarDateKey,
  calendarDateKeyToUtcDate,
  isCalendarDateInMonth,
  monthCalendarDateBounds,
  parseCalendarDateInput,
  toCalendarDate,
} from '@/lib/calendar-date';

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const walletId = searchParams.get('walletId');
    const categoryId = searchParams.get('categoryId');
    const search = searchParams.get('search');
    const limitParam = parseInt(searchParams.get('limit') || '50', 10);
    // A month view is complete: it never cuts the list at a page size (the Expenses page shows the
    // whole month). Only an unqualified list is capped, and the cap is applied by the database.
    const limit = Number.isFinite(limitParam) && limitParam > 0 ? limitParam : 50;
    const month = searchParams.get('month');

    if (!walletId) {
      return NextResponse.json({ error: 'walletId is required' }, { status: 400 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: { walletId_userId: { walletId, userId: user.id } },
    });
    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const where: Prisma.ExpenseWhereInput = { walletId };
    let monthFilter: string | null = null;

    if (month !== null) {
      if (!isValidMonthKey(month)) {
        return NextResponse.json({ error: 'Invalid month' }, { status: 400 });
      }
      // Query one day either side and filter by calendar date, so legacy local-midnight rows at a
      // month boundary still land in the month the user picked.
      const { start, end } = monthCalendarDateBounds(month);
      where.date = {
        gte: new Date(calendarDateKeyToUtcDate(start)!.getTime() - 86_400_000),
        lte: new Date(calendarDateKeyToUtcDate(addDaysToCalendarDateKey(end, 1))!.getTime() + 86_400_000),
      };
      monthFilter = month;
    }

    if (categoryId && categoryId !== 'all') {
      where.categoryId = categoryId;
    }
    if (search && search.trim() !== '') {
      where.title = { contains: search.trim() };
    }

    const expensesInWindow = await prisma.expense.findMany({
      where,
      include: {
        category: true,
        user: { select: SAFE_USER_SELECT },
        plannedSource: { select: { id: true } },
      },
      orderBy: { date: 'desc' },
      // Month view: every row of the month. Otherwise only the requested page reaches the database.
      ...(monthFilter ? {} : { take: limit }),
    });
    const expenses = monthFilter
      ? expensesInWindow.filter((expense) => isCalendarDateInMonth(expense.date, monthFilter!))
      : expensesInWindow;

    return NextResponse.json({ expenses });
  } catch (error) {
    console.error('Error fetching expenses:', error);
    return NextResponse.json({ error: 'Failed to fetch expenses' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const body = await req.json();

    const { walletId, title, amount, categoryId, date, notes, isRecurring } = body;

    if (!walletId || !title || amount === undefined || isNaN(parseFloat(amount))) {
      return NextResponse.json({ error: 'Invalid expense data' }, { status: 400 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: { walletId_userId: { walletId, userId: user.id } },
    });
    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (membership.role === 'VIEWER') {
      return NextResponse.json({ error: 'Viewers cannot edit expenses' }, { status: 403 });
    }

    const expense = await prisma.expense.create({
      data: {
        walletId,
        userId: user.id,
        categoryId: categoryId || null,
        title: title.trim(),
        amount: parseFloat(amount),
        date: (date ? parseCalendarDateInput(date) : null) ?? toCalendarDate(new Date()),
        notes: notes ? notes.trim() : null,
        isRecurring: !!isRecurring,
      },
      include: {
        category: true,
        user: { select: SAFE_USER_SELECT },
      },
    });

    await prisma.activityLog.create({
      data: {
        walletId,
        userId: user.id,
        action: 'EXPENSE_ADDED',
        details: encodeActivityDetails('EXPENSE_ADDED', {
          user: user.name,
          title: expense.title,
          amount: expense.amount.toFixed(2),
        }),
      },
    });

    return NextResponse.json({ expense }, { status: 201 });
  } catch (error) {
    console.error('Error adding expense:', error);
    return NextResponse.json({ error: 'Failed to add expense' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Expense id is required' }, { status: 400 });
    }

    const expense = await prisma.expense.findUnique({
      where: { id },
      include: { plannedSource: { select: { id: true } } },
    });
    if (!expense) {
      return NextResponse.json({ error: 'Expense not found' }, { status: 404 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: { walletId_userId: { walletId: expense.walletId, userId: user.id } },
    });
    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (membership.role === 'VIEWER') {
      return NextResponse.json({ error: 'Viewers cannot edit expenses' }, { status: 403 });
    }

    // A settled payment's expense is not an ordinary expense: deleting it would leave the payment
    // PAID while its money vanished from the month. Undo the settlement instead (unpay/unrealize).
    if (expense.invoiceId || expense.plannedSource) {
      return NextResponse.json({ error: 'Undo the settlement instead of deleting its expense' }, { status: 409 });
    }

    await prisma.expense.delete({
      where: { id },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting expense:', error);
    return NextResponse.json({ error: 'Failed to delete expense' }, { status: 500 });
  }
}
