import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';

type Json = Record<string, unknown>;

/*
 * Review item 8: a month view is the complete list of that month, never cut at a page size. The
 * Expenses page asked for limit=200, so the 201st expense of a month silently disappeared. Only an
 * unqualified list is capped, and the cap is applied by the database.
 */
async function call(path: string, userId: string): Promise<{ status: number; data: Json }> {
  const res = await fetch(`${BASE_URL}${path}`, { headers: { 'x-user-id': userId } });
  const text = await res.text();
  return { status: res.status, data: text ? (JSON.parse(text) as Json) : {} };
}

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
      data: { name: `Limit Owner ${suffix}`, email: `limit-${suffix}@example.com` },
    });
    userIds.push(owner.id);
    const wallet = await prisma.wallet.create({
      data: { name: `Limit ${suffix}`, members: { create: [{ userId: owner.id, role: 'OWNER' }] } },
    });
    walletIds.push(wallet.id);

    const month = '2031-03';
    for (const [index, amount] of [10, 20, 30].entries()) {
      await prisma.expense.create({
        data: {
          walletId: wallet.id,
          userId: owner.id,
          title: `Limit ${index} ${suffix}`,
          amount,
          date: new Date(`${month}-1${index}T00:00:00.000Z`),
        },
      });
    }

    const monthView = await call(`/api/expenses?walletId=${wallet.id}&month=${month}&limit=1`, owner.id);
    assert.equal(monthView.status, 200);
    assert.equal((monthView.data.expenses as unknown[]).length, 3, 'the whole month comes back, not one row');

    const unqualified = await call(`/api/expenses?walletId=${wallet.id}&limit=1`, owner.id);
    assert.equal(unqualified.status, 200);
    assert.equal((unqualified.data.expenses as unknown[]).length, 1, 'an unqualified list honours the limit');

    console.log('✓ a month view is never cut at a page size; an unqualified list still is');
  } finally {
    await prisma.expense.deleteMany({ where: { walletId: { in: walletIds } } });
    await prisma.walletMember.deleteMany({ where: { walletId: { in: walletIds } } });
    await prisma.wallet.deleteMany({ where: { id: { in: walletIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error('❌ Expenses limit test failed:', error);
  await prisma.$disconnect();
  process.exit(1);
});
