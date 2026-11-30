import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import {
  buildUpcomingPayments,
  type UpcomingPaymentInvoiceInput,
  type UpcomingPaymentsModel,
} from './upcoming-payments';
import type { CalendarDate } from './calendar-date';
import type { MonthKey } from './month';

type Db = Prisma.TransactionClient | typeof prisma;

export interface LoadUpcomingPaymentsOptions {
  monthKey: MonthKey;
  today: CalendarDate;
  /** Invoices already loaded by the caller, to avoid a second wallet-wide query. */
  invoices?: UpcomingPaymentInvoiceInput[];
}

/**
 * Loads everything the upcoming-payments read model needs for one shared budget: all its bills and
 * subscriptions (paid rows are dropped by the model) and its pending one-off planned expenses, with
 * the goal each one is saved for.
 */
export async function loadUpcomingPayments(
  db: Db,
  walletId: string,
  { monthKey, today, invoices }: LoadUpcomingPaymentsOptions
): Promise<UpcomingPaymentsModel> {
  const [invoiceRows, plannedExpenses] = await Promise.all([
    invoices
      ? Promise.resolve(invoices)
      : db.invoiceBill.findMany({
          where: { walletId },
          include: { category: true },
          orderBy: { dueDate: 'asc' },
        }),
    db.plannedExpense.findMany({
      where: { walletId, status: 'PENDING' },
      include: {
        category: true,
        savingsBucket: { select: { id: true, name: true, color: true, status: true } },
      },
      orderBy: { expectedDate: 'asc' },
    }),
  ]);

  return buildUpcomingPayments({
    invoices: invoiceRows,
    plannedExpenses,
    monthKey,
    today,
  });
}
