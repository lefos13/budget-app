import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { encodeActivityDetails } from '@/lib/activity-log';
import { addRecurrenceInterval, rollForwardInterval } from '@/lib/recurrence';
import { toCalendarDateKey } from '@/lib/calendar-date';
import { SAFE_USER_SELECT } from '@/lib/safe-user';

class UndoRefusedError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'UndoRefusedError';
  }
}

/**
 * Undo of Εξόφληση: re-opens a settled bill or subscription, deletes the one expense settling
 * created and removes the occurrence settling rolled forward, so the household is back exactly
 * where it was before the tap. Refused (409) when the next occurrence has itself been settled,
 * because undoing would then leave a gap in the series.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const user = await getCurrentUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const invoice = await prisma.invoiceBill.findUnique({ where: { id } });
    if (!invoice) {
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: { walletId_userId: { walletId: invoice.walletId, userId: user.id } },
    });
    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (membership.role === 'VIEWER') {
      return NextResponse.json({ error: 'Viewers cannot undo payments' }, { status: 403 });
    }

    const result = await prisma.$transaction(async (tx) => {
      const reopened = await tx.invoiceBill.updateMany({
        where: { id, status: 'PAID' },
        data: { status: 'PENDING', paidAt: null, paidByUserId: null },
      });
      if (reopened.count === 0) {
        throw new UndoRefusedError('Not settled', 409);
      }

      const interval = rollForwardInterval(invoice);
      const nextDue = interval ? addRecurrenceInterval(invoice.dueDate, interval) : null;
      if (nextDue) {
        // Remove only the row this settlement created. A hand-entered next occurrence that settling
        // adopted into the series is released back to its own series, never deleted.
        const created = await tx.invoiceBill.findFirst({ where: { rolledFromId: invoice.id } });
        if (created) {
          if (created.status === 'PAID') {
            throw new UndoRefusedError('Next occurrence already settled', 409);
          }
          await tx.expense.deleteMany({ where: { invoiceId: created.id } });
          await tx.invoiceBill.delete({ where: { id: created.id } });
        } else {
          const adopted = await tx.invoiceBill.findFirst({ where: { adoptedFromId: invoice.id } });
          if (adopted) {
            await tx.invoiceBill.update({
              where: { id: adopted.id },
              data: { seriesId: randomUUID(), adoptedFromId: null },
            });
          } else {
            // Legacy settlements (before the origin columns) carry no record of what they created:
            // match the series row on the next due date, as the old implementation did.
            const nextKey = toCalendarDateKey(nextDue);
            const candidates = await tx.invoiceBill.findMany({
              where: { walletId: invoice.walletId, seriesId: invoice.seriesId, id: { not: id } },
            });
            const legacyNext = candidates.find((row) => toCalendarDateKey(row.dueDate) === nextKey);
            if (legacyNext) {
              if (legacyNext.status === 'PAID') {
                throw new UndoRefusedError('Next occurrence already settled', 409);
              }
              await tx.expense.deleteMany({ where: { invoiceId: legacyNext.id } });
              await tx.invoiceBill.delete({ where: { id: legacyNext.id } });
            }
          }
        }
      }

      await tx.expense.deleteMany({ where: { invoiceId: id } });

      await tx.activityLog.create({
        data: {
          walletId: invoice.walletId,
          userId: user.id,
          action: invoice.type === 'SUBSCRIPTION' ? 'SUBSCRIPTION_UNPAID' : 'BILL_UNPAID',
          details: encodeActivityDetails(
            invoice.type === 'SUBSCRIPTION' ? 'SUBSCRIPTION_UNPAID' : 'BILL_UNPAID',
            {
              user: user.name,
              title: invoice.title,
              amount: invoice.amount.toFixed(2),
            }
          ),
        },
      });

      return tx.invoiceBill.findUnique({
        where: { id },
        include: { category: true, paidByUser: { select: SAFE_USER_SELECT } },
      });
    });

    return NextResponse.json({ invoice: result });
  } catch (error) {
    if (error instanceof UndoRefusedError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error undoing invoice payment:', error);
    return NextResponse.json({ error: 'Failed to undo payment' }, { status: 500 });
  }
}
