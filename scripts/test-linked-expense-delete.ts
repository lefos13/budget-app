import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';

type Json = Record<string, unknown>;

/*
 * Review item 3: the detail sheet must not let a user delete the expense of a settled bill or
 * subscription on its own (the payment stays PAID and the money vanishes from the month). The server
 * refuses with 409; the reverse of the settlement (unpay) is the way back.
 */
async function call(method: string, path: string, userId: string, body?: unknown): Promise<{ status: number; data: Json }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'x-user-id': userId,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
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
      data: { name: `Linked Owner ${suffix}`, email: `linked-${suffix}@example.com` },
    });
    userIds.push(owner.id);
    const wallet = await prisma.wallet.create({
      data: {
        name: `Linked ${suffix}`,
        members: { create: [{ userId: owner.id, role: 'OWNER' }] },
        categories: { create: [{ name: 'Bills', icon: 'Receipt', color: '#6366f1' }] },
      },
      include: { categories: true },
    });
    walletIds.push(wallet.id);

    const bill = await prisma.invoiceBill.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        categoryId: wallet.categories[0].id,
        title: `Settled ${suffix}`,
        amount: 21,
        dueDate: new Date('2031-02-10T00:00:00Z'),
        status: 'PENDING',
      },
    });
    assert.equal((await call('POST', `/api/invoices/${bill.id}/pay`, owner.id)).status, 200);

    const expense = await prisma.expense.findFirstOrThrow({ where: { invoiceId: bill.id } });
    const refused = await call('DELETE', `/api/expenses?id=${expense.id}`, owner.id);
    assert.equal(refused.status, 409, JSON.stringify(refused.data));
    assert.ok(await prisma.expense.findUnique({ where: { id: expense.id } }), 'the expense is still there');
    assert.equal((await prisma.invoiceBill.findUnique({ where: { id: bill.id } }))?.status, 'PAID', 'still settled');

    // The way back is the reverse of the settlement, which removes the expense with the payment.
    assert.equal((await call('POST', `/api/invoices/${bill.id}/unpay`, owner.id)).status, 200);
    assert.equal(await prisma.expense.findUnique({ where: { id: expense.id } }), null, 'undo removes it');
    assert.equal((await prisma.invoiceBill.findUnique({ where: { id: bill.id } }))?.status, 'PENDING');

    console.log('✓ a settled payment\'s expense cannot be deleted; undo the settlement instead');
  } finally {
    await prisma.expense.deleteMany({ where: { walletId: { in: walletIds } } });
    await prisma.invoiceBill.deleteMany({ where: { walletId: { in: walletIds } } });
    await prisma.walletMember.deleteMany({ where: { walletId: { in: walletIds } } });
    await prisma.wallet.deleteMany({ where: { id: { in: walletIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error('❌ Linked-expense delete test failed:', error);
  await prisma.$disconnect();
  process.exit(1);
});
