import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { SAFE_USER_SELECT } from '@/lib/safe-user';
import { encodeActivityDetails } from '@/lib/activity-log';
import { addRecurrenceInterval, rollForwardInterval } from '@/lib/recurrence';
import {
  displayInvoiceStatus,
  parseCalendarDateInput,
  settledExpenseDate,
  toCalendarDateKey,
  todayCalendarDateKey,
} from '@/lib/calendar-date';

type InvoiceRow = {
  id: string;
  walletId: string;
  userId: string;
  type: string;
  title: string;
  amount: number;
  categoryId: string | null;
  dueDate: Date;
  paidAt: Date | null;
  invoiceNumber: string | null;
};

/**
 * The one linked expense of a settled bill or subscription. Called after the settle update and on
 * a retry of an already-settled subscription whose occurrence predates this behaviour (the one-off
 * backfill creates those too), so retrying never duplicates and never leaves the expense missing.
 */
async function ensureSettledExpense(
  db: Prisma.TransactionClient | typeof prisma,
  invoice: InvoiceRow,
  actingUserId: string
) {
  const existing = await db.expense.findFirst({ where: { invoiceId: invoice.id } });
  if (existing) return existing;

  const paidAt = invoice.paidAt ?? new Date();
  const label = invoice.type === 'SUBSCRIPTION' ? 'subscription' : 'bill';
  const reference = invoice.invoiceNumber ? ` #${invoice.invoiceNumber}` : '';
  return db.expense.create({
    data: {
      walletId: invoice.walletId,
      userId: actingUserId,
      categoryId: invoice.categoryId,
      title: invoice.title,
      amount: invoice.amount,
      date: settledExpenseDate(invoice.dueDate, paidAt),
      invoiceId: invoice.id,
      notes: `Paid ${label}${reference} on ${toCalendarDateKey(paidAt)}`,
    },
  });
}

function parsePaidDate(value: unknown): { date?: Date; error?: string } {
  if (value === undefined) {
    return {};
  }
  if (typeof value !== 'string') {
    return { error: 'paidDate must be a string' };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return { error: 'paidDate must be in YYYY-MM-DD format' };
  }
  const parsed = parseCalendarDateInput(value);
  if (!parsed) {
    return { error: 'paidDate must be a valid calendar date' };
  }
  return { date: parsed };
}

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

    let body: Record<string, unknown> = {};
    const text = await req.text();
    if (text && text.trim().length > 0) {
      try {
        body = JSON.parse(text);
      } catch {
        return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
      }
    }

    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    let paidDateObj: Date | undefined;
    if (body.paidDate !== undefined) {
      const { date, error } = parsePaidDate(body.paidDate);
      if (error || !date) {
        return NextResponse.json({ error: error || 'Invalid paidDate' }, { status: 400 });
      }
      paidDateObj = date;
    }

    const invoice = await prisma.invoiceBill.findUnique({
      where: { id },
      include: {
        category: true,
        paidByUser: { select: SAFE_USER_SELECT },
      },
    });

    if (!invoice) {
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: {
        walletId_userId: {
          walletId: invoice.walletId,
          userId: user.id,
        },
      },
    });

    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (membership.role === 'VIEWER') {
      return NextResponse.json({ error: 'Viewers cannot pay bills' }, { status: 403 });
    }

    // Idempotent: if already PAID, return existing row without changing paidAt/paidBy and without
    // creating a second expense. A subscription settled before subscriptions created expenses gets
    // its one linked expense here (and from the one-off backfill at deploy time).
    if (invoice.status === 'PAID') {
      if (invoice.type === 'SUBSCRIPTION') {
        await ensureSettledExpense(prisma, invoice, invoice.paidByUserId ?? invoice.userId);
      }
      return NextResponse.json({ invoice });
    }

    const effectivePaidAt = paidDateObj ?? new Date();

    const result = await prisma.$transaction(async (tx) => {
      const updateResult = await tx.invoiceBill.updateMany({
        where: {
          id,
          status: { not: 'PAID' },
        },
        data: {
          status: 'PAID',
          paidAt: effectivePaidAt,
          paidByUserId: user.id,
        },
      });

      const updatedInvoice = await tx.invoiceBill.findUnique({
        where: { id },
        include: {
          category: true,
          paidByUser: { select: SAFE_USER_SELECT },
        },
      });

      if (!updatedInvoice) {
        throw new Error('Invoice not found during update');
      }

      if (updateResult.count === 1) {
        // A settled bill and a settled subscription both become exactly one linked expense: the
        // expense list then explains every euro that left the budget.
        await ensureSettledExpense(tx, updatedInvoice, user.id);

        // Recurring roll-forward: when a recurring bill or subscription is paid, create the next occurrence
        const isSubscription = updatedInvoice.type === 'SUBSCRIPTION';
        const effectiveRecurrenceInterval = rollForwardInterval(updatedInvoice);

        if (effectiveRecurrenceInterval) {
          const nextDueDate = addRecurrenceInterval(
            new Date(updatedInvoice.dueDate),
            effectiveRecurrenceInterval
          );

          if (nextDueDate) {
            // Same series, or a manually created look-alike (same type + title) that then joins the series.
            // Rows are matched by calendar date, so a legacy local-midnight row is recognised too.
            const candidates = await tx.invoiceBill.findMany({
              where: {
                walletId: updatedInvoice.walletId,
                OR: [
                  { seriesId: updatedInvoice.seriesId },
                  { title: updatedInvoice.title, type: updatedInvoice.type },
                ],
              },
            });
            const nextKey = toCalendarDateKey(nextDueDate);
            const existingNext = candidates.find((row) => toCalendarDateKey(row.dueDate) === nextKey);

            if (existingNext && existingNext.seriesId !== updatedInvoice.seriesId) {
              // The household entered next month's bill by hand: it joins the series (one occurrence per
              // series) and remembers the settlement that adopted it, so an undo releases it again.
              await tx.invoiceBill.update({
                where: { id: existingNext.id },
                data: {
                  seriesId: updatedInvoice.seriesId,
                  adoptedFromId: updatedInvoice.id,
                },
              });
            }

            if (!existingNext) {
              const nextStatus = displayInvoiceStatus({ dueDate: nextDueDate, status: 'PENDING' }, todayCalendarDateKey());

              await tx.invoiceBill.create({
                data: {
                  walletId: updatedInvoice.walletId,
                  userId: updatedInvoice.userId,
                  categoryId: updatedInvoice.categoryId,
                  title: updatedInvoice.title,
                  amount: updatedInvoice.amount,
                  type: updatedInvoice.type,
                  isRecurring: isSubscription ? true : updatedInvoice.isRecurring,
                  recurrenceInterval: effectiveRecurrenceInterval,
                  reminderDaysBefore: updatedInvoice.reminderDaysBefore,
                  notes: updatedInvoice.notes,
                  invoiceNumber: null,
                  // The reference belongs to the biller relationship, not the occurrence: it carries forward
                  // (still editable next month if the biller issues a new one).
                  rfCode: updatedInvoice.rfCode,
                  paidAt: null,
                  paidByUserId: null,
                  dueDate: nextDueDate,
                  status: nextStatus,
                  seriesId: updatedInvoice.seriesId,
                  // This row exists only because of this settlement: undo removes exactly this one.
                  rolledFromId: updatedInvoice.id,
                },
              });
            }
          }
        }

        await tx.activityLog.create({
          data: {
            walletId: invoice.walletId,
            userId: user.id,
            action: invoice.type === 'SUBSCRIPTION' ? 'SUBSCRIPTION_PAID' : 'BILL_PAID',
            details: encodeActivityDetails(
              invoice.type === 'SUBSCRIPTION' ? 'SUBSCRIPTION_PAID' : 'BILL_PAID',
              {
                user: user.name,
                title: invoice.title,
                amount: invoice.amount.toFixed(2),
              }
            ),
          },
        });
      }

      return updatedInvoice;
    });

    return NextResponse.json({ invoice: result });
  } catch (error) {
    console.error('Error marking invoice as paid:', error);
    return NextResponse.json({ error: 'Failed to mark invoice as paid' }, { status: 500 });
  }
}
