import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';

/**
 * API test for the month summary exposed by GET /api/wallets/[id].
 *
 * It builds a throwaway wallet with deterministic September 2026 data (everyday spending, a settled
 * bill, an upcoming bill, a planned expense, a month bonus and a savings deposit) and checks that:
 * the summary is the same calculation as the projection, its figures match the data, the per-category
 * figures include what is still due, and the pace rules follow the client's `today`.
 */

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(path: string, userId: string) {
  const res = await fetch(`${BASE_URL}${path}`, { headers: { 'x-user-id': userId } });
  const text = await res.text();
  return { status: res.status, data: (text ? JSON.parse(text) : {}) as Json };
}

const utc = (key: string) => new Date(`${key}T00:00:00.000Z`);

async function main() {
  try {
    const probe = await fetch(`${BASE_URL}/api/users`, { signal: AbortSignal.timeout(3000) });
    if (!probe.ok && probe.status !== 401) throw new Error(`status ${probe.status}`);
  } catch {
    console.error(`Server at ${BASE_URL} is unreachable. Please ensure the dev server is running.`);
    process.exit(1);
  }

  const countAll = async () => ({
    user: await prisma.user.count(),
    wallet: await prisma.wallet.count(),
    expense: await prisma.expense.count(),
    invoice: await prisma.invoiceBill.count(),
    planned: await prisma.plannedExpense.count(),
    monthBonus: await prisma.monthBonus.count(),
    bucket: await prisma.savingsBucket.count(),
    transaction: await prisma.savingsTransaction.count(),
  });
  const before = await countAll();
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const userIds: string[] = [];
  const walletIds: string[] = [];

  try {
    const owner = await prisma.user.create({
      data: { name: `Summary Owner ${suffix}`, email: `summary-owner-${suffix}@example.com` },
    });
    userIds.push(owner.id);

    const wallet = await prisma.wallet.create({
      data: {
        name: `Summary Test ${suffix}`,
        monthlyBudget: 2000,
        members: { create: [{ userId: owner.id, role: 'OWNER' }] },
        categories: {
          create: [
            { name: 'Groceries', icon: 'ShoppingCart', color: '#10b981', monthlyLimit: 600 },
            { name: 'Home', icon: 'Home', color: '#3b82f6', monthlyLimit: 400 },
          ],
        },
      },
      include: { categories: true },
    });
    walletIds.push(wallet.id);
    const groceries = wallet.categories.find((c) => c.name === 'Groceries')!;
    const home = wallet.categories.find((c) => c.name === 'Home')!;

    // Everyday spending, plus a settled bill and its linked expense.
    await prisma.expense.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        categoryId: groceries.id,
        title: 'Weekly groceries',
        amount: 450,
        date: utc('2026-09-03'),
      },
    });
    const settledBill = await prisma.invoiceBill.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        categoryId: home.id,
        title: 'Electricity',
        amount: 80,
        dueDate: utc('2026-09-05'),
        status: 'PAID',
        paidAt: utc('2026-09-06'),
      },
    });
    await prisma.expense.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        categoryId: home.id,
        invoiceId: settledBill.id,
        title: 'Electricity',
        amount: 80,
        date: utc('2026-09-06'),
      },
    });
    // Still to pay: an upcoming bill and a planned expense.
    await prisma.invoiceBill.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        categoryId: home.id,
        title: 'Water',
        amount: 300,
        dueDate: utc('2026-09-25'),
        status: 'PENDING',
      },
    });
    await prisma.plannedExpense.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        categoryId: groceries.id,
        title: 'Furniture',
        amount: 200,
        expectedDate: utc('2026-09-28'),
        status: 'PENDING',
      },
    });
    // Outside money for the month and money moved into savings.
    await prisma.monthBonus.create({
      data: { walletId: wallet.id, userId: owner.id, monthKey: '2026-09', amount: 100 },
    });
    const general = await prisma.savingsBucket.create({
      data: { walletId: wallet.id, kind: 'GENERAL', name: 'Savings' },
    });
    await prisma.savingsTransaction.create({
      data: {
        walletId: wallet.id,
        bucketId: general.id,
        userId: owner.id,
        type: 'DEPOSIT',
        amount: 150,
        date: utc('2026-09-10'),
      },
    });

    const get = (month: string, today: string) =>
      call(`/api/wallets/${wallet.id}?month=${month}&today=${today}`, owner.id);

    // 1. The summary is one calculation: every figure agrees with the projection and the data.
    const sept = await get('2026-09', '2026-09-10');
    assert.equal(sept.status, 200);
    const summary = sept.data.metrics.summary;
    assert.ok(summary, 'metrics.summary is exposed');
    assert.deepEqual(summary.projection, sept.data.metrics.projection, 'summary.projection is the response projection');
    assert.equal(summary.freeToSpend, sept.data.metrics.projection.projectedRemaining);
    assert.equal(summary.stillToPay, sept.data.metrics.projection.committedTotal);
    assert.equal(summary.spent, sept.data.metrics.totalSpentMonth);
    assert.equal(summary.saved, sept.data.metrics.savings.deposited);

    assert.equal(summary.spent, 530); // groceries 450 + settled bill 80
    assert.equal(summary.stillToPay, 500); // water 300 + planned 200
    assert.equal(summary.saved, 150);
    assert.equal(summary.freeToSpend, 920); // 2000 + 100 bonus − 530 − 150 − 500
    assert.equal(summary.asOf, '2026-09-10');
    assert.equal(summary.isForecast, false);
    console.log('✓ 1. summary figures match the data and the projection');

    // 2. Per-category spent and still due, including the limit share of both.
    const byName = new Map(summary.categories.map((c: Json) => [c.name, c]));
    const catGroceries = byName.get('Groceries') as Json;
    const catHome = byName.get('Home') as Json;
    assert.equal(catGroceries.spent, 450);
    assert.equal(catGroceries.stillDue, 200);
    assert.equal(catGroceries.percentage, 108); // (450 + 200) / 600
    assert.equal(catHome.spent, 80);
    assert.equal(catHome.stillDue, 300);
    assert.equal(catHome.percentage, 95); // (80 + 300) / 400
    const apiCategories = new Map(sept.data.categories.map((c: Json) => [c.name, c]));
    assert.equal((apiCategories.get('Home') as Json).stillDue, 300, 'the categories response carries stillDue too');
    console.log('✓ 2. per-category spent and still due');

    // 3. Pace: no verdict before day 5, on pace on day 10 (the settled bill is not everyday spending).
    const early = await get('2026-09', '2026-09-04');
    assert.equal(early.data.metrics.summary.pace.verdict, 'none');
    assert.equal(early.data.metrics.summary.pace.reason, 'beforeFirstVerdictDay');

    assert.equal(summary.pace.everydaySpent, 450);
    assert.equal(summary.pace.everydayAllowance, 1370); // free 920 + the 450 already spent
    assert.equal(summary.pace.allowanceToDate, 456.67); // 1,370 × 10/30
    assert.equal(summary.pace.verdict, 'onPace');
    console.log('✓ 3. no verdict before day 5; the pace compares everyday spending only');

    // 4. A later month is a forecast and has no verdict; the figures are still there.
    const oct = await get('2026-10', '2026-09-10');
    assert.equal(oct.status, 200);
    assert.equal(oct.data.metrics.summary.isForecast, true);
    assert.equal(oct.data.metrics.summary.pace.verdict, 'none');
    assert.equal(oct.data.metrics.summary.pace.reason, 'forecast');
    // The September bill left unpaid still counts against October; the planned expense does not carry.
    assert.equal(oct.data.metrics.summary.stillToPay, 300);
    assert.equal(oct.data.metrics.summary.freeToSpend, 1700);
    console.log('✓ 4. a future month is a forecast');
  } finally {
    await prisma.wallet.deleteMany({ where: { id: { in: walletIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    const after = await countAll();
    assert.deepEqual(after, before, 'throwaway data removed; pre-existing row counts unchanged');
    await prisma.$disconnect();
  }
  console.log('\n✅ All month summary API tests passed; row counts restored.');
}

main().catch(async (err) => {
  console.error('❌ Month summary API test failed:', err);
  await prisma.$disconnect();
  process.exit(1);
});
