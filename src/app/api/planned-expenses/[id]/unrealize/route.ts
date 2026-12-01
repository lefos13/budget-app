import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { SAFE_USER_SELECT } from '@/lib/safe-user';
import { encodeActivityDetails } from '@/lib/activity-log';

class UndoRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UndoRefusedError';
  }
}

/**
 * Undo of Εξόφληση for a one-off planned payment: back to PENDING, with the expense it created
 * deleted. A payment linked to a goal cannot be undone (409): it drew from the append-only savings
 * ledger and may have closed the goal, which is not safely reversible.
 */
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
    const planned = await prisma.plannedExpense.findUnique({ where: { id } });
    if (!planned) {
      return NextResponse.json({ error: 'Planned expense not found' }, { status: 404 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: { walletId_userId: { walletId: planned.walletId, userId: user.id } },
    });
    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (membership.role === 'VIEWER') {
      return NextResponse.json({ error: 'Viewers cannot undo payments' }, { status: 403 });
    }

    const result = await prisma.$transaction(async (tx) => {
      if (planned.savingsBucketId) {
        throw new UndoRefusedError('Linked to a goal');
      }
      const reopened = await tx.plannedExpense.updateMany({
        where: { id, status: 'REALIZED' },
        data: { status: 'PENDING', realizedExpenseId: null },
      });
      if (reopened.count === 0) {
        throw new UndoRefusedError('Not settled');
      }
      if (planned.realizedExpenseId) {
        await tx.expense.deleteMany({ where: { id: planned.realizedExpenseId } });
      }
      await tx.activityLog.create({
        data: {
          walletId: planned.walletId,
          userId: user.id,
          action: 'PLANNED_EXPENSE_UNREALIZED',
          details: encodeActivityDetails('PLANNED_EXPENSE_UNREALIZED', {
            user: user.name,
            title: planned.title,
            amount: planned.amount.toFixed(2),
          }),
        },
      });
      return tx.plannedExpense.findUnique({ where: { id }, include: { category: true, user: { select: SAFE_USER_SELECT } } });
    });

    return NextResponse.json({ plannedExpense: result });
  } catch (error) {
    if (error instanceof UndoRefusedError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error('Error undoing planned expense payment:', error);
    return NextResponse.json({ error: 'Failed to undo payment' }, { status: 500 });
  }
}
