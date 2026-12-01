import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';

/*
 * API seam for the one date rule: a bill due today is never overdue, a bill due yesterday is overdue
 * everywhere, the wallet summary echoes the client's "today", and settling a bill records its expense
 * on the calendar day (stored at UTC midnight). Runs against the dev server in test:api.
 */
async function main() {
  const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
  console.log(`Connecting to server at ${BASE_URL}...`);

  try {
    const probe = await fetch(`${BASE_URL}/api/users`, { signal: AbortSignal.timeout(3000) });
    if (!probe.ok && probe.status !== 401) {
      console.error(`Server returned status ${probe.status}`);
      process.exit(1);
    }
  } catch {
    console.error(`Server at ${BASE_URL} is unreachable. Please ensure the dev server is running.`);
    process.exit(1);
  }

  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  let userId: string | null = null;
  let walletId: string | null = null;

  try {
    const user = await prisma.user.create({
      data: { name: `Date Rule ${suffix}`, email: `date-rule-${suffix}@example.com` },
    });
    userId = user.id;

    const wallet = await prisma.wallet.create({
      data: {
        name: `Date Rule ${suffix}`,
        monthlyBudget: 2000,
        members: { create: [{ userId: user.id, role: 'OWNER' }] },
      },
    });
    walletId = wallet.id;

    const today = '2026-12-15';
    const headers = { 'x-user-id': user.id, 'Content-Type': 'application/json' };

    const create = async (title: string, amount: number, dueDate: string) => {
      const res = await fetch(`${BASE_URL}/api/invoices`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ walletId: wallet.id, title, amount, dueDate }),
      });
      assert.equal(res.status, 201, `POST invoice ${title} → ${res.status}`);
      return (await res.json()).invoice as { id: string };
    };

    const dueToday = await create('Due today', 10, today);
    const dueYesterday = await create('Due yesterday', 20, '2026-12-14');
    const dueTomorrow = await create('Due tomorrow', 30, '2026-12-16');
    // Legacy local-midnight value for Dec 15 (stored 2026-12-14T22:00Z in winter).
    const legacyToday = await create('Legacy today', 40, '2026-12-14T22:00:00.000Z');
    const legacyStored = await prisma.invoiceBill.findUnique({ where: { id: legacyToday.id } });
    assert.equal(legacyStored?.dueDate.toISOString(), '2026-12-15T00:00:00.000Z', 'POST normalises to UTC midnight');
    console.log('✓ POST stores domain dates at UTC midnight of their Athens calendar day');

    const listRes = await fetch(`${BASE_URL}/api/invoices?walletId=${wallet.id}&today=${today}`, { headers });
    assert.equal(listRes.status, 200);
    const list = (await listRes.json()) as {
      today: string;
      invoices: { id: string; title: string; overdue: boolean }[];
    };
    assert.equal(list.today, today, 'the client calendar date is echoed');
    const byTitle = new Map(list.invoices.map((inv) => [inv.title, inv]));
    assert.equal(byTitle.get('Due today')?.overdue, false, 'due today is not overdue');
    assert.equal(byTitle.get('Legacy today')?.overdue, false, 'legacy local midnight of today is not overdue');
    assert.equal(byTitle.get('Due tomorrow')?.overdue, false);
    assert.equal(byTitle.get('Due yesterday')?.overdue, true, 'due yesterday is overdue');
    console.log('✓ GET /api/invoices derives overdue from the date rule, not the stored status');

    const overdueRes = await fetch(`${BASE_URL}/api/invoices?walletId=${wallet.id}&today=${today}&status=OVERDUE`, { headers });
    const overdueList = (await overdueRes.json()) as { invoices: { id: string }[] };
    assert.deepEqual(overdueList.invoices.map((inv) => inv.id), [dueYesterday.id], 'only yesterday is overdue');
    console.log('✓ status=OVERDUE returns exactly the past-due unsettled bills');

    const patchRes = await fetch(`${BASE_URL}/api/invoices/${dueTomorrow.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ dueDate: '2026-12-20' }),
    });
    assert.equal(patchRes.status, 200);
    const patched = await prisma.invoiceBill.findUnique({ where: { id: dueTomorrow.id } });
    assert.equal(patched?.dueDate.toISOString(), '2026-12-20T00:00:00.000Z', 'PATCH normalises to UTC midnight');
    assert.equal(patched?.status, 'PENDING');
    console.log('✓ PATCH normalises the due date and derives PENDING from the date rule');

    const walletRes = await fetch(`${BASE_URL}/api/wallets/${wallet.id}?month=2026-12&today=${today}`, { headers });
    assert.equal(walletRes.status, 200);
    const walletJson = (await walletRes.json()) as {
      today: string;
      metrics: { overdueCount: number; pendingCount: number; projection: { billsDue: number } };
      invoices: { id: string; overdue: boolean }[];
    };
    assert.equal(walletJson.today, today);
    assert.equal(walletJson.metrics.overdueCount, 1, 'wallet summary counts exactly one overdue bill');
    assert.equal(
      walletJson.metrics.projection.billsDue,
      100,
      'still to pay = 10 + 20 + 30 + 40 (all due this month, none paid)'
    );
    assert.equal(walletJson.invoices.find((inv) => inv.id === dueToday.id)?.overdue, false);
    console.log('✓ the wallet summary uses the same day and the same still-to-pay total');

    const payRes = await fetch(`${BASE_URL}/api/invoices/${dueYesterday.id}/pay`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ paidDate: '2026-12-14' }),
    });
    assert.equal(payRes.status, 200);
    const paid = await prisma.invoiceBill.findUnique({ where: { id: dueYesterday.id } });
    assert.equal(paid?.status, 'PAID');
    const expense = await prisma.expense.findFirst({ where: { invoiceId: dueYesterday.id } });
    assert.equal(expense?.date.toISOString(), '2026-12-14T00:00:00.000Z', 'settled expense keeps the calendar day');

    const afterRes = await fetch(`${BASE_URL}/api/invoices?walletId=${wallet.id}&today=${today}`, { headers });
    const afterList = (await afterRes.json()) as { invoices: { id: string; overdue: boolean }[] };
    assert.equal(afterList.invoices.find((inv) => inv.id === dueYesterday.id)?.overdue, false, 'settled is never overdue');
    console.log('✓ settling a past-due bill makes it settled everywhere without moving its day');

    console.log('\n🎉 ALL INVOICE DATE-RULE API TESTS PASSED!\n');
  } catch (err) {
    console.error('❌ Test failed:', err);
    process.exitCode = 1;
  } finally {
    if (walletId) await prisma.wallet.delete({ where: { id: walletId } }).catch(() => {});
    if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main();
