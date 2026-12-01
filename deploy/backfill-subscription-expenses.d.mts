import type { Prisma, PrismaClient } from '@prisma/client';

/** A Prisma client or an interactive-transaction client (the import route uses one). */
export type BackfillDb = PrismaClient | Prisma.TransactionClient;

export interface BackfillOptions {
  /** Restrict to one wallet (import/tests); production runs over every wallet. */
  walletId?: string;
  /** Receives one human-readable line per wallet and touched month; defaults to console.log. */
  log?: (line: string) => void;
}

/** One month's figures before and after: the same used budget, with subscriptions inside spent. */
export interface BackfillMonthFigure {
  monthKey: string;
  spentBefore: number;
  subscriptionsBefore: number;
  spentAfter: number;
  subscriptionsAfter: number;
}

export interface BackfillWalletSummary {
  id: string;
  name: string;
  created: number;
  months: BackfillMonthFigure[];
}

export interface BackfillSummary {
  wallets: BackfillWalletSummary[];
  created: number;
  monthsChecked: number;
}

/** Calendar date ('YYYY-MM-DD') of an instant in `timeZone` (default Europe/Athens). */
export function calendarDateKeyOf(value: Date | string, timeZone?: string): string;

/** The day a settled subscription used to charge: its payment day, or the due month's first day when paid early. */
export function subscriptionChargeKey(invoice: { dueDate: Date | string; paidAt: Date | string | null }): string;

/** The stored (UTC midnight) date of the expense that settles the subscription. */
export function subscriptionExpenseDate(invoice: { dueDate: Date | string; paidAt: Date | string | null }): Date;

/** Creates the missing linked expense for every paid subscription occurrence; idempotent. */
export function backfillSubscriptionExpenses(db: BackfillDb, options?: BackfillOptions): Promise<BackfillSummary>;

/** Release entry: the whole backfill in one transaction (a failure leaves the database untouched). */
export function runBackfillSubscriptionExpenses(
  client: PrismaClient,
  options?: BackfillOptions
): Promise<BackfillSummary>;
