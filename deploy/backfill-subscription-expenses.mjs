/**
 * One-off, idempotent backfill: every settled subscription occurrence gets the linked expense that
 * the Expenses list now promises.
 *
 * Subscriptions used to lower the budget without ever creating an `Expense`, so a settled
 * subscription never appeared in the Expenses list. Settling one now creates exactly one linked
 * expense (like a bill); this step creates the missing one for every occurrence settled before
 * that change. It is dated on the day the subscription was paid (falling back to its due date) and
 * attributed to the payer (falling back to the creator).
 *
 * Money must not move: before the backfill a paid subscription charged the month it was paid in,
 * or its due month when it was paid early. The expense uses exactly that month, so every month's
 * figures stay identical; the step logs each wallet's before/after figures and aborts if any
 * month's used budget changes.
 *
 * Plain ESM on purpose: the production release ships the standalone server (with @prisma/client)
 * but no tsx or dev dependencies. deploy/deploy-release.sh runs this file directly after
 * `prisma migrate deploy` and before the symlink swap, so a failure aborts the deploy. The local
 * tsx script (scripts/backfill-subscription-expenses.ts) and the import route import the same
 * function. The calendar-date handling mirrors src/lib/calendar-date.ts (the release cannot import
 * TypeScript) and is deliberately small.
 */

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const APP_TIME_ZONE = 'Europe/Athens';
const round2 = (value) => Math.round(value * 100) / 100;

function pad(value) {
  return String(value).padStart(2, '0');
}

/** Calendar date ('YYYY-MM-DD') of an instant in `timeZone`, the same rule as calendar-date.ts. */
export function calendarDateKeyOf(value, timeZone = APP_TIME_ZONE) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new RangeError(`Invalid domain date: ${String(value)}`);
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type) => Number(parts.find((entry) => entry.type === type)?.value);
  return `${String(part('year')).padStart(4, '0')}-${pad(part('month'))}-${pad(part('day'))}`;
}

/** Stored form of a calendar date: UTC midnight. */
function utcDateOfKey(key) {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

/**
 * The month a settled subscription used to charge (the projection's old `paidInMonth` rule): its
 * payment month, or its due month when it was paid before that month started.
 */
export function subscriptionChargeKey(invoice) {
  const dueKey = calendarDateKeyOf(invoice.dueDate);
  const paidKey = invoice.paidAt ? calendarDateKeyOf(invoice.paidAt) : dueKey;
  const dueMonthStart = `${dueKey.slice(0, 7)}-01`;
  return paidKey < dueMonthStart ? dueMonthStart : paidKey;
}

/** The expense counts against the month the subscription always charged. */
export function subscriptionExpenseDate(invoice) {
  return utcDateOfKey(subscriptionChargeKey(invoice));
}

/** Net expense money of one row, matching the month summary (the savings-funded part was budgeted at deposit time). */
function netExpense(expense) {
  return Math.max(0, expense.amount - (expense.savingsFundedAmount ?? 0));
}

function addFigure(map, monthKey, field, amount) {
  const figure = map.get(monthKey) ?? { spent: 0, subscriptions: 0 };
  figure[field] = round2(figure[field] + amount);
  map.set(monthKey, figure);
}

/**
 * Before: expenses that exist now plus each unlinked paid subscription under the old rule.
 * After: the same expenses plus the backfilled ones, with no separate subscription term.
 */
function figuresOf(expenses, unlinkedSubscriptions) {
  const map = new Map();
  for (const expense of expenses) {
    addFigure(map, calendarDateKeyOf(expense.date).slice(0, 7), 'spent', netExpense(expense));
  }
  for (const invoice of unlinkedSubscriptions) {
    addFigure(map, subscriptionChargeKey(invoice).slice(0, 7), 'subscriptions', invoice.amount);
  }
  return map;
}

function usedOf(figure) {
  return round2(figure.spent + figure.subscriptions);
}

function centsEqual(a, b) {
  return Math.round(a * 100) === Math.round(b * 100);
}

/**
 * Creates the missing linked expense for every paid subscription occurrence of the given wallets.
 * Returns per-wallet figures; throws (after logging) when a month's used budget would change.
 * `walletId` limits the run (import/tests); production runs over every wallet.
 */
export async function backfillSubscriptionExpenses(db, options = {}) {
  const { walletId, log } = options;
  const write = log ?? ((line) => console.log(line));

  const wallets = await db.wallet.findMany({
    where: walletId ? { id: walletId } : {},
    select: { id: true, name: true },
    orderBy: { createdAt: 'asc' },
  });
  if (!wallets.length) return { wallets: [], created: 0, monthsChecked: 0 };

  const walletIds = wallets.map((wallet) => wallet.id);
  const invoices = await db.invoiceBill.findMany({
    where: { walletId: { in: walletIds }, type: 'SUBSCRIPTION', status: 'PAID' },
    select: {
      id: true,
      walletId: true,
      userId: true,
      paidByUserId: true,
      categoryId: true,
      title: true,
      amount: true,
      dueDate: true,
      paidAt: true,
    },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
  });
  const expenses = await db.expense.findMany({
    where: { walletId: { in: walletIds } },
    select: { id: true, walletId: true, invoiceId: true, date: true, amount: true, savingsFundedAmount: true },
  });

  const linkedIds = new Set(expenses.map((expense) => expense.invoiceId).filter(Boolean));
  const unlinked = invoices.filter((invoice) => !linkedIds.has(invoice.id));

  const walletFigures = [];
  let created = 0;
  const now = new Date();

  for (const wallet of wallets) {
    const walletExpenses = expenses.filter((expense) => expense.walletId === wallet.id);
    const walletUnlinked = unlinked.filter((invoice) => invoice.walletId === wallet.id);
    const before = figuresOf(walletExpenses, walletUnlinked);

    if (walletUnlinked.length === 0) {
      walletFigures.push({ id: wallet.id, name: wallet.name, created: 0, months: [] });
      continue;
    }

    // Plan first: a row whose expense cannot land in the month the subscription always charged
    // would move money between months. Abort before writing anything.
    const plan = walletUnlinked.map((invoice) => {
      const chargeKey = subscriptionChargeKey(invoice);
      return { invoice, date: utcDateOfKey(chargeKey), chargeMonth: chargeKey.slice(0, 7) };
    });

    for (const { invoice, date } of plan) {
      const paidKey = invoice.paidAt ? calendarDateKeyOf(invoice.paidAt) : calendarDateKeyOf(invoice.dueDate);
      await db.expense.create({
        data: {
          walletId: wallet.id,
          // The payer, falling back to the creator: the same attribution a fresh settlement has.
          userId: invoice.paidByUserId ?? invoice.userId,
          categoryId: invoice.categoryId,
          invoiceId: invoice.id,
          title: invoice.title,
          amount: invoice.amount,
          date,
          notes: `Paid subscription on ${paidKey}`,
          createdAt: now,
        },
      });
      created += 1;
    }

    const after = figuresOf(
      await db.expense.findMany({
        where: { walletId: wallet.id },
        select: { date: true, amount: true, savingsFundedAmount: true },
      }),
      []
    );

    // One line per month the backfill touches: the same money, now inside "spent".
    for (const monthKey of new Set(plan.map((entry) => entry.chargeMonth))) {
      const beforeFigure = before.get(monthKey) ?? { spent: 0, subscriptions: 0 };
      const afterFigure = after.get(monthKey) ?? { spent: 0, subscriptions: 0 };
      write(
        `[backfill-subscription-expenses] wallet "${wallet.name}" (${wallet.id}) ${monthKey}: ` +
          `spent ${beforeFigure.spent.toFixed(2)} + subscriptions ${beforeFigure.subscriptions.toFixed(2)} = ` +
          `${usedOf(beforeFigure).toFixed(2)} → spent ${afterFigure.spent.toFixed(2)} + subscriptions ` +
          `${afterFigure.subscriptions.toFixed(2)} = ${usedOf(afterFigure).toFixed(2)}`
      );
    }

    const monthKeys = new Set([...before.keys(), ...after.keys()]);
    const months = [...monthKeys].sort().map((monthKey) => {
      const beforeFigure = before.get(monthKey) ?? { spent: 0, subscriptions: 0 };
      const afterFigure = after.get(monthKey) ?? { spent: 0, subscriptions: 0 };
      if (!centsEqual(usedOf(beforeFigure), usedOf(afterFigure))) {
        throw new Error(
          `[backfill-subscription-expenses] wallet "${wallet.name}" (${wallet.id}) month ${monthKey}: ` +
            `used budget would change from ${usedOf(beforeFigure).toFixed(2)} to ${usedOf(afterFigure).toFixed(2)}`
        );
      }
      return {
        monthKey,
        spentBefore: round2(beforeFigure.spent),
        subscriptionsBefore: round2(beforeFigure.subscriptions),
        spentAfter: round2(afterFigure.spent),
        subscriptionsAfter: round2(afterFigure.subscriptions),
      };
    });

    walletFigures.push({ id: wallet.id, name: wallet.name, created: plan.length, months });
    write(
      `[backfill-subscription-expenses] wallet "${wallet.name}" (${wallet.id}): ${plan.length} expense(s) created, ` +
        `${months.length} month(s) checked, used budget identical`
    );
  }

  return {
    wallets: walletFigures,
    created,
    monthsChecked: walletFigures.reduce((sum, wallet) => sum + wallet.months.length, 0),
  };
}

/**
 * Release entry: the whole backfill in ONE transaction, so a mid-run failure leaves no partial rows
 * (the old release counts paid subscriptions separately; a partial run would double-count them).
 * The month-figures check throws inside the transaction and therefore rolls everything back.
 * Import and tests call `backfillSubscriptionExpenses` with their own transaction instead.
 */
export async function runBackfillSubscriptionExpenses(client, options = {}) {
  return client.$transaction((tx) => backfillSubscriptionExpenses(tx, options), {
    maxWait: 10000,
    timeout: 300000,
  });
}

/** Release/local CLI entry: connect with DATABASE_URL, backfill atomically, report, exit non-zero on failure. */
async function main() {
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const summary = await runBackfillSubscriptionExpenses(prisma);
    console.log(
      `[backfill-subscription-expenses] done: ${summary.created} expense(s) created, ` +
        `${summary.monthsChecked} month(s) checked across ${summary.wallets.length} wallet(s)`
    );
    if (summary.created === 0) {
      console.log('[backfill-subscription-expenses] nothing to do (already backfilled)');
    }
  } finally {
    await prisma.$disconnect();
  }
}

/** True when this file is the entry point (realpath, so a symlinked temp path still matches). */
function invokedDirectly() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (invokedDirectly()) {
  main().catch((error) => {
    console.error('[backfill-subscription-expenses] failed:', error);
    process.exit(1);
  });
}
