import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import { toCalendarDateKey } from '../src/lib/calendar-date';

/*
 * API tests for subscriptions settling into expenses (ticket #9).
 *
 * Settling a subscription creates exactly one linked expense (retries and parallel calls never
 * duplicate it), the expense shows up in the Expenses API and inside the month summary's "spent",
 * and importing a file from before this change backfills the missing expenses for its settled
 * subscription occurrences.
 */

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(path: string, userId: string, init: RequestInit = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'x-user-id': userId,
      ...(init.headers ?? {}),
    },
  });
  const text = await res.text();
  return { status: res.status, data: (text ? JSON.parse(text) : {}) as Json };
}

const utc = (key: string) => new Date(`${key}T00:00:00.000Z`);
const round2 = (x: number) => Math.round(x * 100) / 100;

async function main() {
  try {
    const probe = await fetch(`${BASE_URL}/api/users`, { signal: AbortSignal.timeout(3000) });
    if (!probe.ok && probe.status !== 401) throw new Error(`status ${probe.status}`);
  } catch {
    console.error(`Server at ${BASE_URL} is unreachable. Please ensure the dev server is running.`);
    process.exit(1);
  }

  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const userIds: string[] = [];
  const walletIds: string[] = [];

  try {
    const owner = await prisma.user.create({
      data: { name: `Subscription API Owner ${suffix}`, email: `sub-api-owner-${suffix}@example.com` },
    });
    const payer = await prisma.user.create({
      data: { name: `Subscription API Payer ${suffix}`, email: `sub-api-payer-${suffix}@example.com` },
    });
    userIds.push(owner.id, payer.id);

    const wallet = await prisma.wallet.create({
      data: {
        name: `Subscription API ${suffix}`,
        monthlyBudget: 1000,
        members: {
          create: [
            { userId: owner.id, role: 'OWNER' },
            { userId: payer.id, role: 'MEMBER' },
          ],
        },
        categories: { create: [{ name: 'Subscriptions', icon: 'Repeat', color: '#6366f1', monthlyLimit: 100 }] },
      },
      include: { categories: true },
    });
    walletIds.push(wallet.id);
    const category = wallet.categories[0];
    const monthKey = toCalendarDateKey(new Date()).slice(0, 7);
    const todayKey = toCalendarDateKey(new Date());

    // 1. Settle a subscription: one linked expense, visible in Expenses, inside the month summary's spent.
    const subscription = await prisma.invoiceBill.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        categoryId: category.id,
        title: `Netflix ${suffix}`,
        amount: 17.99,
        dueDate: utc(todayKey),
        status: 'PENDING',
        type: 'SUBSCRIPTION',
        isRecurring: true,
        recurrenceInterval: 'MONTHLY',
      },
    });

    const walletBefore = await call(`/api/wallets/${wallet.id}?month=${monthKey}&today=${todayKey}`, owner.id);
    assert.equal(walletBefore.status, 200);
    const spentBefore = walletBefore.data.metrics.summary.spent as number;
    assert.equal(walletBefore.data.metrics.summary.projection.subscriptionsPaid, undefined, 'no separate paid-subscriptions term');

    const settled = await call(`/api/invoices/${subscription.id}/pay`, payer.id, {
      method: 'POST',
      body: JSON.stringify({ paidDate: todayKey }),
    });
    assert.equal(settled.status, 200, `Expected 200 settling a subscription, got ${settled.status}`);
    assert.equal(settled.data.invoice.status, 'PAID');
    assert.equal(settled.data.invoice.paidByUserId, payer.id);

    const linked = await prisma.expense.findMany({ where: { invoiceId: subscription.id } });
    assert.equal(linked.length, 1, 'settling a subscription creates exactly one linked expense');
    const linkedExpense = linked[0];
    assert.equal(linkedExpense.amount, 17.99);
    assert.equal(linkedExpense.title, subscription.title);
    assert.equal(linkedExpense.categoryId, category.id);
    assert.equal(linkedExpense.userId, payer.id, 'the payer is the expense author');
    assert.equal(linkedExpense.savingsFundedAmount, 0);
    assert.equal(linkedExpense.date.toISOString(), utc(todayKey).toISOString());

    const expenses = await call(`/api/expenses?walletId=${wallet.id}&month=${monthKey}`, owner.id);
    assert.equal(expenses.status, 200);
    assert.ok(
      expenses.data.expenses.some((expense: Json) => expense.id === linkedExpense.id && expense.title === subscription.title),
      'the settled subscription appears in the Expenses list'
    );

    const walletAfter = await call(`/api/wallets/${wallet.id}?month=${monthKey}&today=${todayKey}`, owner.id);
    assert.equal(walletAfter.status, 200);
    assert.equal(round2(walletAfter.data.metrics.summary.spent - spentBefore), 17.99, 'spent includes the settled subscription');
    assert.equal(
      round2(walletAfter.data.metrics.summary.stillToPay - walletBefore.data.metrics.summary.stillToPay),
      -17.99,
      'the settled subscription leaves what is still to pay'
    );
    assert.equal(
      round2(walletAfter.data.metrics.summary.freeToSpend - walletBefore.data.metrics.summary.freeToSpend),
      0,
      'settling moves money from still-to-pay into spent; free to spend is unchanged'
    );

    // 2. Retrying (and a parallel retry) never duplicates it.
    const retries = await Promise.all([
      call(`/api/invoices/${subscription.id}/pay`, owner.id, { method: 'POST' }),
      call(`/api/invoices/${subscription.id}/pay`, payer.id, { method: 'POST' }),
    ]);
    assert.deepEqual(retries.map((res) => res.status), [200, 200]);
    assert.equal(
      await prisma.expense.count({ where: { invoiceId: subscription.id } }),
      1,
      'retrying a settled subscription never duplicates its expense'
    );

    // 3. Retrying a subscription settled before this change (no linked expense) creates its one expense.
    const legacyPaid = await prisma.invoiceBill.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        categoryId: category.id,
        title: `Legacy Spotify ${suffix}`,
        amount: 11.99,
        dueDate: utc('2026-05-10'),
        status: 'PAID',
        type: 'SUBSCRIPTION',
        isRecurring: true,
        recurrenceInterval: 'MONTHLY',
        paidAt: utc('2026-05-10'),
        paidByUserId: payer.id,
      },
    });
    assert.equal(await prisma.expense.count({ where: { invoiceId: legacyPaid.id } }), 0);
    const retriedLegacy = await call(`/api/invoices/${legacyPaid.id}/pay`, owner.id, { method: 'POST' });
    assert.equal(retriedLegacy.status, 200);
    const legacyExpense = await prisma.expense.findFirst({ where: { invoiceId: legacyPaid.id } });
    assert.ok(legacyExpense, 'the retry backfills the missing expense');
    assert.equal(legacyExpense.userId, payer.id, 'attributed to the original payer');
    assert.equal(legacyExpense.date.toISOString(), '2026-05-10T00:00:00.000Z', 'dated on the paid date');
    assert.equal(legacyPaid.paidAt?.toISOString(), (await prisma.invoiceBill.findUniqueOrThrow({ where: { id: legacyPaid.id } })).paidAt?.toISOString(), 'the retry keeps the original paid date');
    const retriedAgain = await call(`/api/invoices/${legacyPaid.id}/pay`, owner.id, { method: 'POST' });
    assert.equal(retriedAgain.status, 200);
    assert.equal(await prisma.expense.count({ where: { invoiceId: legacyPaid.id } }), 1, 'and never a second one');

    // 4. Importing an older file (2.0/2.1) runs the same backfill on its settled subscriptions.
    const importWallet = await prisma.wallet.create({
      data: {
        name: `Subscription Import ${suffix}`,
        monthlyBudget: 800,
        members: {
          create: [
            { userId: owner.id, role: 'OWNER' },
            { userId: payer.id, role: 'MEMBER' },
          ],
        },
      },
    });
    walletIds.push(importWallet.id);
    const imported = await call(`/api/wallets/${importWallet.id}/import`, owner.id, {
      method: 'POST',
      body: JSON.stringify({
        version: '2.0',
        invoices: [
          {
            title: `Imported settled sub ${suffix}`,
            amount: 25,
            type: 'SUBSCRIPTION',
            dueDate: '2026-09-20',
            status: 'PAID',
            paidAt: '2026-09-20',
            paidBy: { name: payer.name, email: payer.email },
            recurring: true,
          },
        ],
      }),
    });
    assert.equal(imported.status, 200, `Expected 200 importing, got ${imported.status}: ${JSON.stringify(imported.data)}`);
    assert.equal(imported.data.imported.invoices, 1);
    assert.equal(imported.data.imported.subscriptionExpenses, 1, 'the import backfills the settled occurrence');
    const importedInvoice = await prisma.invoiceBill.findFirstOrThrow({
      where: { walletId: importWallet.id, title: `Imported settled sub ${suffix}` },
    });
    const importedExpense = await prisma.expense.findMany({ where: { invoiceId: importedInvoice.id } });
    assert.equal(importedExpense.length, 1);
    assert.equal(importedExpense[0].date.toISOString(), '2026-09-20T00:00:00.000Z');
    const importedPayer = await prisma.user.findUniqueOrThrow({ where: { email: payer.email! } });
    assert.equal(importedExpense[0].userId, importedPayer.id, 'attributed to the paidBy user from the file');

    // A 2.3 export that already carries the expense backfills nothing extra.
    const exportRes = await call(`/api/wallets/${wallet.id}/export`, owner.id);
    assert.equal(exportRes.status, 200);
    assert.equal(exportRes.data.version, '2.5');
    const freshWallet = await prisma.wallet.create({
      data: {
        name: `Subscription Export Target ${suffix}`,
        monthlyBudget: 800,
        members: { create: [{ userId: owner.id, role: 'OWNER' }] },
      },
    });
    walletIds.push(freshWallet.id);
    const reimported = await call(`/api/wallets/${freshWallet.id}/import`, owner.id, {
      method: 'POST',
      body: JSON.stringify(exportRes.data),
    });
    assert.equal(reimported.status, 200);
    assert.equal(reimported.data.imported.subscriptionExpenses, 0, 'a current export already links its expenses');
    const roundtripSettled = await prisma.invoiceBill.findFirstOrThrow({
      where: { walletId: freshWallet.id, title: subscription.title },
    });
    assert.equal(
      await prisma.expense.count({ where: { invoiceId: roundtripSettled.id } }),
      1,
      'the round trip keeps exactly one linked expense per settled subscription'
    );

    console.log('✓ settle: one linked expense in the Expenses API and inside the month summary');
    console.log('✓ retry/parallel: never duplicated, and a pre-change occurrence is backfilled once');
    console.log('✓ import: older files backfill, a current export round-trips without doubling');
    console.log('\n🎉 Subscription-expense API tests passed!\n');
  } finally {
    for (const walletId of walletIds) {
      await prisma.activityLog.deleteMany({ where: { walletId } }).catch(() => {});
      await prisma.expense.deleteMany({ where: { walletId } }).catch(() => {});
      await prisma.plannedExpense.deleteMany({ where: { walletId } }).catch(() => {});
      await prisma.invoiceBill.deleteMany({ where: { walletId } }).catch(() => {});
      await prisma.category.deleteMany({ where: { walletId } }).catch(() => {});
      await prisma.savingsTransaction.deleteMany({ where: { walletId } }).catch(() => {});
      await prisma.savingsBucket.deleteMany({ where: { walletId } }).catch(() => {});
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

main().catch((error) => {
  console.error('❌ Subscription-expense API tests failed:', error);
  process.exit(1);
});
