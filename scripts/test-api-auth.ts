import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';

type Json = Record<string, unknown>;

/*
 * Review item 7 (also live on main): every /api route must authenticate the caller, check that they
 * belong to the shared budget they read or change, and never return a whole User row (passwordHash,
 * email). 
 * Needs the dev server (BASE_URL, default :3000) against the same database, in mock auth.
 */
async function call(
  method: string,
  path: string,
  options: { userId?: string | null; unauthenticated?: boolean; body?: unknown } = {}
): Promise<{ status: number; data: Json; text: string }> {
  const headers: Record<string, string> = {};
  if (options.userId) headers['x-user-id'] = options.userId;
  if (options.unauthenticated) headers['x-auth-mode'] = 'normal';
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await res.text();
  let data: Json = {};
  try {
    data = text ? (JSON.parse(text) as Json) : {};
  } catch {
    data = { raw: text };
  }
  return { status: res.status, data, text };
}

/** Every key path in a JSON value that is named `passwordHash`. */
function passwordHashPaths(value: unknown, path = '$'): string[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => passwordHashPaths(item, `${path}[${index}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([key, child]) => [
      ...(key === 'passwordHash' ? [`${path}.${key}`] : []),
      ...passwordHashPaths(child, `${path}.${key}`),
    ]);
  }
  return [];
}

async function main() {
  try {
    const probe = await fetch(`${BASE_URL}/api/users`, { signal: AbortSignal.timeout(3000) });
    if (!probe.ok && probe.status !== 401) throw new Error(`status ${probe.status}`);
  } catch {
    console.error(`Server at ${BASE_URL} is unreachable. Please ensure the dev server is running.`);
    process.exit(1);
  }

  const household = await prisma.wallet.findFirst({
    where: { name: 'Household & Living' },
    include: { members: { include: { user: true } }, categories: true },
  });
  assert.ok(household, 'the seeded household exists');
  const owner = household.members.find((member) => member.role === 'OWNER')!.user;
  const viewer = household.members.find((member) => member.role === 'VIEWER')?.user ?? null;
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;

  const userIds: string[] = [];
  const walletIds: string[] = [];
  const invoiceIds: string[] = [];
  const expenseIds: string[] = [];

  const mkUser = async (label: string) => {
    const user = await prisma.user.create({
      data: { name: `Auth ${label} ${suffix}`, email: `auth-${label}-${suffix}@example.com` },
    });
    userIds.push(user.id);
    return user;
  };

  try {
    const outsider = await mkUser('outsider');
    const secondOwner = await mkUser('ownerTwo');
    const secondWallet = await prisma.wallet.create({
      data: {
        name: `Auth Other ${suffix}`,
        members: { create: [{ userId: secondOwner.id, role: 'OWNER' }] },
        categories: { create: [{ name: 'Other', icon: 'Tag', color: '#6366f1' }] },
      },
      include: { categories: true },
    });
    walletIds.push(secondWallet.id);

    const seededExpense = await prisma.expense.findFirst({ where: { walletId: household.id } });
    assert.ok(seededExpense, 'the seeded household has an expense');

    console.log('1. Anonymous and non-member callers are rejected on every household read...');
    const reads = [
      `/api/expenses?walletId=${household.id}`,
      `/api/invoices?walletId=${household.id}`,
      `/api/planned-expenses?walletId=${household.id}`,
      `/api/payments?walletId=${household.id}`,
      `/api/wallets/${household.id}`,
      `/api/wallets/${household.id}/savings`,
      `/api/wallets/${household.id}/export`,
      `/api/wallets/${household.id}/invites`,
    ];
    for (const path of reads) {
      assert.equal((await call('GET', path, { unauthenticated: true })).status, 401, `anonymous ${path}`);
      assert.equal((await call('GET', path, { userId: outsider.id })).status, 403, `non-member ${path}`);
    }
    console.log(`   ✓ ${reads.length} read endpoints: 401 unauthenticated, 403 non-member`);

    console.log('2. Anonymous and non-member callers cannot delete or create money...');
    assert.equal(
      (await call('DELETE', `/api/expenses?id=${seededExpense.id}`, { unauthenticated: true })).status,
      401
    );
    assert.equal(
      (await call('DELETE', `/api/expenses?id=${seededExpense.id}`, { userId: outsider.id })).status,
      403
    );
    const outsiderBill = await prisma.invoiceBill.create({
      data: {
        walletId: secondWallet.id,
        userId: secondOwner.id,
        title: `Auth bill ${suffix}`,
        amount: 10,
        dueDate: new Date('2031-01-10T00:00:00Z'),
        status: 'PENDING',
      },
    });
    invoiceIds.push(outsiderBill.id);
    assert.equal(
      (await call('DELETE', `/api/invoices?id=${outsiderBill.id}`, { unauthenticated: true })).status,
      401
    );
    assert.equal(
      (await call('DELETE', `/api/invoices?id=${outsiderBill.id}`, { userId: outsider.id })).status,
      403
    );
    assert.equal(
      (
        await call('POST', '/api/expenses', {
          userId: outsider.id,
          body: { walletId: household.id, title: 'Intrusion', amount: 5 },
        })
      ).status,
      403
    );
    assert.equal(
      (
        await call('POST', '/api/invoices', {
          userId: outsider.id,
          body: { walletId: household.id, title: 'Intrusion', amount: 5, dueDate: '2031-01-10' },
        })
      ).status,
      403
    );
    const outsiderExpense = await prisma.expense.create({
      data: {
        walletId: secondWallet.id,
        userId: secondOwner.id,
        title: `Auth expense ${suffix}`,
        amount: 4,
        date: new Date('2031-01-10T00:00:00Z'),
      },
    });
    expenseIds.push(outsiderExpense.id);
    assert.equal(
      (await call('PATCH', `/api/expenses/${outsiderExpense.id}`, { userId: outsider.id, body: { amount: 1 } }))
        .status,
      403
    );
    assert.ok(await prisma.invoiceBill.findUnique({ where: { id: outsiderBill.id } }), 'the bill still exists');
    assert.ok(await prisma.expense.findUnique({ where: { id: seededExpense.id } }), 'the expense still exists');
    console.log('   ✓ DELETE expense/invoice and POST expense/invoice refuse anonymous and non-members');

    console.log('3. No response carries a password hash...');
    const invite = await prisma.walletInvite.findFirst({ where: { walletId: household.id } });
    const bodies: Array<{ path: string; promise: Promise<{ status: number; data: Json }> }> = [
      { path: '/api/wallets', promise: call('GET', '/api/wallets', { userId: owner.id }) },
      { path: `/api/wallets/${household.id}`, promise: call('GET', `/api/wallets/${household.id}`, { userId: owner.id }) },
      {
        path: `/api/expenses?walletId=${household.id}`,
        promise: call('GET', `/api/expenses?walletId=${household.id}`, { userId: owner.id }),
      },
      {
        path: `/api/invoices?walletId=${household.id}`,
        promise: call('GET', `/api/invoices?walletId=${household.id}`, { userId: owner.id }),
      },
      {
        path: `/api/planned-expenses?walletId=${household.id}`,
        promise: call('GET', `/api/planned-expenses?walletId=${household.id}`, { userId: owner.id }),
      },
      {
        path: `/api/payments?walletId=${household.id}`,
        promise: call('GET', `/api/payments?walletId=${household.id}`, { userId: owner.id }),
      },
      {
        path: `/api/wallets/${household.id}/savings`,
        promise: call('GET', `/api/wallets/${household.id}/savings`, { userId: owner.id }),
      },
      {
        path: `/api/wallets/${household.id}/export`,
        promise: call('GET', `/api/wallets/${household.id}/export`, { userId: owner.id }),
      },
      { path: '/api/invites/pending', promise: call('GET', '/api/invites/pending', { userId: owner.id }) },
      { path: '/api/users', promise: call('GET', '/api/users') },
    ];
    if (invite) {
      bodies.push({ path: `/api/invite/${invite.code}`, promise: call('GET', `/api/invite/${invite.code}`) });
    }
    for (const { path, promise } of bodies) {
      const response = await promise;
      assert.equal(response.status, 200, `${path} answered ${response.status}`);
      assert.deepEqual(passwordHashPaths(response.data), [], `passwordHash leaked by ${path}`);
    }
    if (viewer) {
      const viewing = await call('GET', `/api/wallets/${household.id}`, { userId: viewer.id });
      assert.equal(viewing.status, 200);
      assert.deepEqual(passwordHashPaths(viewing.data), [], 'passwordHash leaked to a viewer');
    }
    console.log(`   ✓ ${bodies.length} responses scanned, no passwordHash anywhere`);

    console.log('\n✅ API auth, safe-user and regression tests passed.');
  } finally {
    await prisma.expense.deleteMany({ where: { id: { in: expenseIds } } });
    await prisma.expense.deleteMany({ where: { invoiceId: { in: invoiceIds } } });
    await prisma.invoiceBill.deleteMany({ where: { id: { in: invoiceIds } } });
    await prisma.wallet.deleteMany({ where: { id: { in: walletIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error('❌ API auth test failed:', error);
  await prisma.$disconnect();
  process.exit(1);
});
