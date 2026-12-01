import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import { computeMonthSummary, type MonthSummary } from '../src/lib/month-summary';
import { computeSavingsMonth } from '../src/lib/savings';
import { loadSavingsInputs } from '../src/lib/savings-server';
import { isCalendarDateInMonth, toCalendarDateKey } from '../src/lib/calendar-date';
import { backfillSubscriptionExpenses, runBackfillSubscriptionExpenses } from '../deploy/backfill-subscription-expenses.mjs';

/*
 * The one-off backfill of linked expenses for already-settled subscription occurrences.
 *
 * The check that matters: a month's money must not move. Before the backfill a settled
 * subscription was charged to the month it was paid in (its due month when paid early) and
 * counted as "subscriptions paid"; afterwards the same amount is one linked expense in that month
 * and the month summary counts it inside "spent". Everything else — used budget, remaining, still
 * to pay, free to spend, per-category still due — stays identical.
 */

const round2 = (x: number) => Math.round(x * 100) / 100;

/** The rule the old projection used for a settled subscription, spelled out independently. */
function legacyChargeMonth(dueDate: Date | string, paidAt: Date | string | null): string {
  const dueKey = toCalendarDateKey(dueDate);
  const paidKey = paidAt ? toCalendarDateKey(paidAt) : dueKey;
  const dueMonthStart = `${dueKey.slice(0, 7)}-01`;
  return (paidKey < dueMonthStart ? dueMonthStart : paidKey).slice(0, 7);
}

async function summaryFor(walletId: string, monthKey: string, today: string): Promise<MonthSummary> {
  const wallet = await prisma.wallet.findUniqueOrThrow({
    where: { id: walletId },
    include: { categories: true },
  });
  const expenses = (await prisma.expense.findMany({ where: { walletId } })).filter((expense) =>
    isCalendarDateInMonth(expense.date, monthKey)
  );
  const invoices = await prisma.invoiceBill.findMany({ where: { walletId } });
  const linked = await prisma.expense.findMany({
    where: { walletId, invoiceId: { not: null } },
    select: { invoiceId: true, date: true },
  });
  const linkedDate = new Map<string, Date>();
  for (const row of linked) {
    if (!row.invoiceId) continue;
    const existing = linkedDate.get(row.invoiceId);
    if (!existing || row.date < existing) linkedDate.set(row.invoiceId, row.date);
  }

  const { inputs } = await loadSavingsInputs(prisma, walletId);
  const savingsMonth = computeSavingsMonth(inputs, monthKey, new Date());

  return computeMonthSummary({
    monthKey,
    today,
    monthlyBudget: wallet.monthlyBudget,
    categories: wallet.categories,
    expenses: expenses.map((expense) => ({
      amount: expense.amount,
      categoryId: expense.categoryId,
      savingsFundedAmount: expense.savingsFundedAmount,
      invoiceId: expense.invoiceId,
      plannedExpenseId: null,
    })),
    bills: invoices.map((invoice) => ({
      type: invoice.type,
      amount: invoice.amount,
      dueDate: invoice.dueDate,
      status: invoice.status,
      paidAt: invoice.paidAt,
      linkedExpenseDate: linkedDate.get(invoice.id) ?? null,
      categoryId: invoice.categoryId,
    })),
    planned: [],
    savings: {
      deposited: savingsMonth.deposited,
      savingsDue: savingsMonth.savingsDue,
      boost: savingsMonth.boost,
    },
    bonus: 0,
  });
}

async function run() {
  console.log('🧪 Starting subscription-expense backfill test suite...\n');

  const walletIds: string[] = [];
  const userIds: string[] = [];

  try {
    const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const creator = await prisma.user.create({
      data: { name: `Backfill Creator ${suffix}`, email: `backfill-creator-${suffix}@example.com` },
    });
    const payer = await prisma.user.create({
      data: { name: `Backfill Payer ${suffix}`, email: `backfill-payer-${suffix}@example.com` },
    });
    userIds.push(creator.id, payer.id);

    const wallet = await prisma.wallet.create({
      data: {
        name: `Backfill ${suffix}`,
        monthlyBudget: 3000,
        members: {
          create: [
            { userId: creator.id, role: 'OWNER' },
            { userId: payer.id, role: 'MEMBER' },
          ],
        },
        categories: { create: [{ name: 'Subscriptions', icon: 'Repeat', color: '#6366f1' }] },
      },
      include: { categories: true },
    });
    walletIds.push(wallet.id);
    const category = wallet.categories[0];

    const subscription = (
      title: string,
      amount: number,
      dueDate: string,
      paidAt: string | null,
      paidByUserId: string | null = null,
      status = 'PAID'
    ) =>
      prisma.invoiceBill.create({
        data: {
          walletId: wallet.id,
          userId: creator.id,
          categoryId: category.id,
          title,
          amount,
          dueDate: new Date(dueDate),
          status,
          type: 'SUBSCRIPTION',
          isRecurring: true,
          recurrenceInterval: 'MONTHLY',
          paidAt: paidAt ? new Date(paidAt) : null,
          paidByUserId,
        },
      });

    const paidInMonth = await subscription('Paid in month', 20, '2026-09-10T00:00:00.000Z', '2026-09-10T00:00:00.000Z', payer.id);
    const paidLate = await subscription('Paid late', 30, '2026-11-20T00:00:00.000Z', '2026-12-03T00:00:00.000Z');
    const paidEarly = await subscription('Paid early', 40, '2026-03-05T00:00:00.000Z', '2026-02-25T00:00:00.000Z', payer.id);
    const paidWithoutDate = await subscription('Paid without date', 15, '2026-07-01T00:00:00.000Z', null);
    const unpaid = await subscription('Still unpaid', 25, '2026-09-25T00:00:00.000Z', null, null, 'PENDING');

    // Unrelated data the backfill must leave alone: everyday spending and a legacy paid bill.
    await prisma.expense.create({
      data: { walletId: wallet.id, userId: payer.id, title: 'Groceries', amount: 100, date: new Date('2026-09-12T00:00:00.000Z') },
    });
    const legacyPaidBill = await prisma.invoiceBill.create({
      data: {
        walletId: wallet.id,
        userId: creator.id,
        categoryId: category.id,
        title: 'Legacy paid bill',
        amount: 60,
        dueDate: new Date('2026-08-10T00:00:00.000Z'),
        status: 'PAID',
        type: 'BILL',
        paidAt: new Date('2026-08-12T00:00:00.000Z'),
      },
    });

    // Months the four settled occurrences touch, plus a month with only ordinary data.
    const months = ['2026-03', '2026-07', '2026-08', '2026-09', '2026-12', '2027-01'];
    const before = new Map<string, MonthSummary>();
    for (const monthKey of months) before.set(monthKey, await summaryFor(wallet.id, monthKey, '2026-12-20'));

    // The old projection's subscription term for a month, straight from the old rule.
    const legacySubs = new Map<string, number>();
    for (const invoice of [paidInMonth, paidLate, paidEarly, paidWithoutDate]) {
      const monthKey = legacyChargeMonth(invoice.dueDate, invoice.paidAt);
      legacySubs.set(monthKey, round2((legacySubs.get(monthKey) ?? 0) + invoice.amount));
    }
    assert.deepEqual(
      [...legacySubs.entries()].sort(),
      [
        ['2026-03', 40],
        ['2026-07', 15],
        ['2026-09', 20],
        ['2026-12', 30],
      ],
      'the old rule charges the payment month, or the due month when paid early'
    );

    const lines: string[] = [];
    const firstRun = await backfillSubscriptionExpenses(prisma, { walletId: wallet.id, log: (line) => lines.push(line) });
    assert.equal(firstRun.created, 4, 'one expense per settled subscription without one');
    assert.ok(lines.some((line) => line.includes('2026-09: spent 100.00 + subscriptions 20.00 = 120.00')), 'logs the month figures');
    assert.ok(lines.some((line) => line.includes('used budget identical')), 'logs the wallet result');

    // 1. Every month's figures are the same money as before, with subscriptions inside spent.
    for (const monthKey of months) {
      const beforeSummary = before.get(monthKey)!;
      const afterSummary = await summaryFor(wallet.id, monthKey, '2026-12-20');
      const subs = legacySubs.get(monthKey) ?? 0;
      assert.equal(afterSummary.projection.spent, round2(beforeSummary.projection.spent + subs), `${monthKey}: spent includes the settled subscription`);
      assert.equal(afterSummary.projection.used, round2(beforeSummary.projection.used + subs), `${monthKey}: used budget is unchanged in total`);
      assert.equal(afterSummary.projection.remaining, round2(beforeSummary.projection.remaining - subs), `${monthKey}: remaining reflects the same outflow`);
      assert.equal(afterSummary.projection.committedTotal, beforeSummary.projection.committedTotal, `${monthKey}: still to pay unchanged`);
      assert.equal(afterSummary.projection.projectedRemaining, round2(beforeSummary.projection.projectedRemaining - subs), `${monthKey}: free to spend unchanged`);
      assert.equal(afterSummary.stillToPay, beforeSummary.stillToPay, `${monthKey}: summary still to pay unchanged`);
      assert.equal(afterSummary.freeToSpend, round2(beforeSummary.freeToSpend - subs), `${monthKey}: summary free to spend unchanged`);
      assert.equal(afterSummary.saved, beforeSummary.saved, `${monthKey}: savings untouched`);
      assert.deepEqual(
        afterSummary.categories.map((c) => [c.id, c.stillDue, c.percentage]),
        beforeSummary.categories.map((c) => [c.id, c.stillDue, c.percentage]),
        `${monthKey}: per-category still due and percentage unchanged`
      );
      assert.deepEqual(
        afterSummary.categories.map((c) => [c.id, c.spent]),
        beforeSummary.categories.map((c) => [c.id, round2(c.spent + subs)]),
        `${monthKey}: the settled subscription is spent in its category`
      );
    }

    // 2. The unpaid subscription keeps its place: still due in September, carried over later.
    const september = await summaryFor(wallet.id, '2026-09', '2026-12-20');
    assert.equal(september.projection.subscriptionsDue, 25, 'the unsettled subscription is still due in its month');
    const december = await summaryFor(wallet.id, '2026-12', '2026-12-20');
    assert.equal(december.projection.carryOverSubscriptions, 25, 'the unsettled one carries over later');
    assert.equal('subscriptionsPaid' in september.projection, false, 'the separate paid-subscriptions term is gone');

    // 3. Dates and attribution: payment day, due month start when paid early, due day without a paid date.
    const expenses = await prisma.expense.findMany({ where: { walletId: wallet.id, invoiceId: { not: null } } });
    const byInvoice = new Map(expenses.map((expense) => [expense.invoiceId!, expense]));
    assert.equal(byInvoice.size, 4, 'exactly one expense per settled occurrence');
    assert.equal(byInvoice.get(paidInMonth.id)!.date.toISOString(), '2026-09-10T00:00:00.000Z');
    assert.equal(byInvoice.get(paidLate.id)!.date.toISOString(), '2026-12-03T00:00:00.000Z');
    assert.equal(byInvoice.get(paidEarly.id)!.date.toISOString(), '2026-03-01T00:00:00.000Z', 'paid before its month charges the due month');
    assert.equal(byInvoice.get(paidWithoutDate.id)!.date.toISOString(), '2026-07-01T00:00:00.000Z');
    assert.equal(byInvoice.get(paidInMonth.id)!.userId, payer.id, 'attributed to the payer');
    assert.equal(byInvoice.get(paidLate.id)!.userId, creator.id, 'falls back to the creator');
    assert.equal(byInvoice.get(paidInMonth.id)!.amount, 20);
    assert.equal(byInvoice.get(paidInMonth.id)!.categoryId, category.id);
    assert.equal(byInvoice.get(unpaid.id), undefined, 'an unsettled subscription gets no expense');
    assert.equal(
      await prisma.expense.count({ where: { walletId: wallet.id, invoiceId: legacyPaidBill.id } }),
      0,
      'a legacy paid bill is not touched'
    );

    // 4. Idempotent: a second run creates nothing and the figures stay put.
    const secondRun = await backfillSubscriptionExpenses(prisma, { walletId: wallet.id, log: () => {} });
    assert.equal(secondRun.created, 0, 'second run creates nothing');
    assert.equal(
      await prisma.expense.count({ where: { walletId: wallet.id, invoiceId: { in: [paidInMonth.id, paidLate.id, paidEarly.id, paidWithoutDate.id] } } }),
      4,
      'still exactly one expense per settled occurrence'
    );

    // 5. Scope: another wallet's settled subscription is not backfilled when a wallet is named.
    const other = await prisma.wallet.create({
      data: {
        name: `Backfill Other ${suffix}`,
        monthlyBudget: 500,
        members: { create: [{ userId: creator.id, role: 'OWNER' }] },
      },
    });
    walletIds.push(other.id);
    const otherSub = await prisma.invoiceBill.create({
      data: {
        walletId: other.id,
        userId: creator.id,
        title: 'Other sub',
        amount: 9.99,
        dueDate: new Date('2026-05-01T00:00:00.000Z'),
        status: 'PAID',
        type: 'SUBSCRIPTION',
        paidAt: new Date('2026-05-01T00:00:00.000Z'),
      },
    });
    const scoped = await backfillSubscriptionExpenses(prisma, { walletId: wallet.id, log: () => {} });
    assert.equal(scoped.created, 0);
    assert.equal(await prisma.expense.count({ where: { invoiceId: otherSub.id } }), 0, 'other wallets are untouched');
    const all = await backfillSubscriptionExpenses(prisma, { log: () => {} });
    assert.equal(all.created, 1, 'the unscoped run backfills every wallet');
    assert.equal(await prisma.expense.count({ where: { invoiceId: otherSub.id } }), 1);

    console.log('✓ backfill: one linked expense per settled occurrence, identical month figures, idempotent');

    // 6. The release entry runs the whole backfill in one transaction: a mid-run failure leaves no
    // partial rows, so the still-live old release cannot double-count a subscription.
    const atomic = await prisma.wallet.create({
      data: {
        name: `Backfill Atomic ${suffix}`,
        monthlyBudget: 800,
        members: { create: [{ userId: creator.id, role: 'OWNER' }] },
      },
    });
    walletIds.push(atomic.id);
    for (const [index, amount] of [11, 12].entries()) {
      await prisma.invoiceBill.create({
        data: {
          walletId: atomic.id,
          userId: creator.id,
          title: `Atomic sub ${index}`,
          amount,
          dueDate: new Date(`2026-0${index + 4}-10T00:00:00.000Z`),
          status: 'PAID',
          type: 'SUBSCRIPTION',
          isRecurring: true,
          recurrenceInterval: 'MONTHLY',
          paidAt: new Date(`2026-0${index + 4}-10T00:00:00.000Z`),
        },
      });
    }
    let creates = 0;
    const failingClient = {
      $transaction: (callback: (tx: unknown) => Promise<unknown>, options?: unknown) =>
        prisma.$transaction((tx) => {
          const failing = new Proxy(tx, {
            get(target, prop, receiver) {
              const value = Reflect.get(target, prop, receiver);
              if (prop === 'expense' && value && typeof value === 'object') {
                return new Proxy(value, {
                  get(model, method, modelReceiver) {
                    const fn = Reflect.get(model, method, modelReceiver);
                    if (method !== 'create') return typeof fn === 'function' ? fn.bind(model) : fn;
                    return (...args: unknown[]) => {
                      creates += 1;
                      if (creates === 2) throw new Error('simulated failure');
                      return fn.apply(model, args);
                    };
                  },
                });
              }
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          return callback(failing);
        }, options as never),
    };
    await assert.rejects(
      runBackfillSubscriptionExpenses(failingClient as never, { walletId: atomic.id, log: () => {} }),
      /simulated failure/
    );
    assert.equal(creates, 2, 'the first expense was written before the failure');
    assert.equal(
      await prisma.expense.count({ where: { walletId: atomic.id, invoiceId: { not: null } } }),
      0,
      'the whole backfill is rolled back, so nothing is double-counted'
    );
    console.log('✓ backfill: a mid-run failure rolls the whole run back');

    console.log('\n🎉 Subscription-expense backfill tests passed!\n');
  } finally {
    for (const walletId of walletIds) {
      await prisma.activityLog.deleteMany({ where: { walletId } }).catch(() => {});
      await prisma.expense.deleteMany({ where: { walletId } }).catch(() => {});
      await prisma.plannedExpense.deleteMany({ where: { walletId } }).catch(() => {});
      await prisma.invoiceBill.deleteMany({ where: { walletId } }).catch(() => {});
      await prisma.category.deleteMany({ where: { walletId } }).catch(() => {});
      await prisma.walletMember.deleteMany({ where: { walletId } }).catch(() => {});
      await prisma.wallet.delete({ where: { id: walletId } }).catch(() => {});
    }
    for (const userId of userIds) {
      await prisma.walletMember.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.activityLog.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

run().catch((error) => {
  console.error('❌ Backfill test suite failed:', error);
  process.exit(1);
});
