import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { SAFE_USER_SELECT } from '@/lib/safe-user';
import { encodeActivityDetails } from '@/lib/activity-log';
import { parseCalendarDateInput, toCalendarDate } from '@/lib/calendar-date';
import {
  closeBucketIfEmpty,
  getBucketBalance,
  parseDisposition,
  savingsErrorResponse,
} from '@/lib/savings-server';
import { round2 } from '@/lib/savings';

class AlreadyRealizedError extends Error {
  constructor() {
    super('Already realized');
    this.name = 'AlreadyRealizedError';
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id } = await params;
    const plannedExpense = await prisma.plannedExpense.findUnique({
      where: { id },
    });

    if (!plannedExpense) {
      return NextResponse.json({ error: 'Planned expense not found' }, { status: 404 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: {
        walletId_userId: {
          walletId: plannedExpense.walletId,
          userId: user.id,
        },
      },
    });

    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (membership.role === 'VIEWER') {
      return NextResponse.json(
        { error: 'Viewers cannot realize planned expenses' },
        { status: 403 }
      );
    }

    let body: Record<string, unknown> = {};
    const text = await req.text();
    if (text.trim()) {
      try {
        body = JSON.parse(text);
      } catch {
        return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
      }
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
      }
    }

    let finalAmount = plannedExpense.amount;
    if (body.amount !== undefined && body.amount !== null) {
      let numAmount: number;
      if (typeof body.amount === 'number') {
        numAmount = body.amount;
      } else if (typeof body.amount === 'string' && body.amount.trim() !== '') {
        numAmount = Number(body.amount);
      } else {
        return NextResponse.json(
          { error: 'Amount must be a positive finite number' },
          { status: 400 }
        );
      }

      if (isNaN(numAmount) || !isFinite(numAmount) || numAmount <= 0) {
        return NextResponse.json(
          { error: 'Amount must be a positive finite number' },
          { status: 400 }
        );
      }
      finalAmount = numAmount;
    }

    let expenseDate: Date;
    if (body.date !== undefined && body.date !== null) {
      if (typeof body.date !== 'string') {
        return NextResponse.json({ error: 'Invalid date' }, { status: 400 });
      }
      const trimmedDate = body.date.trim();
      const parsedDate = trimmedDate ? parseCalendarDateInput(trimmedDate) : null;
      if (!parsedDate) {
        return NextResponse.json({ error: 'Invalid date' }, { status: 400 });
      }
      // Expenses are calendar dates: store UTC midnight of the day the user picked.
      expenseDate = parsedDate;
    } else {
      expenseDate = toCalendarDate(new Date());
    }

    const disposition = parseDisposition(body.disposition);
    if (disposition === null) {
      return NextResponse.json({ error: 'Invalid disposition' }, { status: 400 });
    }
    const result = await prisma.$transaction(async (tx) => {
      const updateResult = await tx.plannedExpense.updateMany({
        where: {
          id,
          status: 'PENDING',
        },
        data: {
          status: 'REALIZED',
        },
      });

      if (updateResult.count === 0) {
        throw new AlreadyRealizedError();
      }

      // A linked expense is paid from its bucket first; only the shortfall counts against this month.
      const bucketId = plannedExpense.savingsBucketId;
      const fundedFromSavings = bucketId
        ? round2(Math.min(Math.max(0, await getBucketBalance(tx, bucketId)), finalAmount))
        : 0;

      const expense = await tx.expense.create({
        data: {
          walletId: plannedExpense.walletId,
          userId: user.id,
          categoryId: plannedExpense.categoryId,
          title: plannedExpense.title,
          amount: finalAmount,
          savingsFundedAmount: fundedFromSavings,
          date: expenseDate,
          notes: plannedExpense.notes,
        },
        include: {
          category: true,
          user: { select: SAFE_USER_SELECT },
        },
      });

      if (bucketId && fundedFromSavings > 0) {
        await tx.savingsTransaction.create({
          data: {
            walletId: plannedExpense.walletId,
            bucketId,
            userId: user.id,
            type: 'EXPENSE_DRAW',
            amount: -fundedFromSavings,
            date: expenseDate,
            plannedExpenseId: plannedExpense.id,
            expenseId: expense.id,
          },
        });
      }

      const updatedPlanned = await tx.plannedExpense.update({
        where: { id },
        data: {
          realizedExpenseId: expense.id,
        },
        include: {
          category: true,
          user: { select: SAFE_USER_SELECT },
        },
      });

      await tx.activityLog.create({
        data: {
          walletId: plannedExpense.walletId,
          userId: user.id,
          action: 'PLANNED_EXPENSE_REALIZED',
          details:
            fundedFromSavings > 0
              ? encodeActivityDetails('PLANNED_EXPENSE_REALIZED_WITH_SAVINGS', {
                  user: user.name,
                  title: plannedExpense.title,
                  amount: expense.amount.toFixed(2),
                  fromSavings: fundedFromSavings.toFixed(2),
                })
              : encodeActivityDetails('PLANNED_EXPENSE_REALIZED', {
                  user: user.name,
                  title: plannedExpense.title,
                  amount: expense.amount.toFixed(2),
                }),
        },
      });

      if (plannedExpense.savingsBucketId) {
        await closeBucketIfEmpty(tx, plannedExpense.savingsBucketId, user, disposition);
      }
      return {
        plannedExpense: updatedPlanned,
        expense,
        fundedFromSavings,
      };
    });

    return NextResponse.json(result, { status: 200 });
  } catch (error) {
    if (error instanceof AlreadyRealizedError) {
      return NextResponse.json({ error: 'Already realized' }, { status: 409 });
    }
    const mapped = savingsErrorResponse(error);
    if (mapped) return NextResponse.json(mapped.body, { status: mapped.status });
    console.error('Error realizing planned expense:', error);
    return NextResponse.json(
      { error: 'Failed to realize planned expense' },
      { status: 500 }
    );
  }
}
