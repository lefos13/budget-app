import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import { hashPassword } from '../src/lib/auth';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';

type Json = Record<string, unknown>;

/*
 * Ticket #19, HTTP seam: the account-deletion rules of ADR-0003 as a caller sees them.
 *
 * Needs the dev server (BASE_URL) against the same database. Fixtures are created here and
 * deleted at the end; nothing of the seeded household is touched.
 */

async function call(
  method: string,
  path: string,
  options: { userId?: string | null; cookie?: string; unauthenticated?: boolean; body?: unknown } = {}
): Promise<{ status: number; data: Json; headers: Headers }> {
  const headers: Record<string, string> = {};
  if (options.userId) headers['x-user-id'] = options.userId;
  if (options.cookie) headers.Cookie = options.cookie;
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
  return { status: res.status, data, headers: res.headers };
}

function setCookies(headers: Headers): string[] {
  const getSetCookie = (headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof getSetCookie === 'function') return getSetCookie.call(headers);
  const raw = headers.get('set-cookie');
  return raw ? [raw] : [];
}

function sessionCookieOf(headers: Headers): string | null {
  for (const cookie of setCookies(headers)) {
    const match = cookie.match(/aura_session=([^;]+)/);
    if (match) return `aura_session=${match[1]}`;
  }
  return null;
}

function clearsSessionCookie(headers: Headers): boolean {
  return setCookies(headers).some(
    (cookie) =>
      cookie.includes('aura_session=') &&
      (cookie.includes('Max-Age=0') || cookie.toLowerCase().includes('expires='))
  );
}

async function main() {
  try {
    const probe = await fetch(`${BASE_URL}/api/users`, { signal: AbortSignal.timeout(3000) });
    if (!probe.ok && probe.status !== 401) throw new Error(`status ${probe.status}`);
  } catch {
    console.error(`Server at ${BASE_URL} is unreachable. Please ensure the dev server is running.`);
    process.exit(1);
  }

  console.log('🧪 Starting Account Deletion API tests...\n');

  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const password = 'Password123!';
  const createdEmails: string[] = [];
  const createdWalletIds: string[] = [];

  const mkUser = async (label: string, withPassword = true) => {
    const email = `deletion-${label}-${suffix}@example.com`;
    createdEmails.push(email);
    return prisma.user.create({
      data: {
        email,
        name: `Deletion ${label} ${suffix}`,
        passwordHash: withPassword ? hashPassword(password) : null,
      },
    });
  };

  const mkWallet = async (name: string, members: { userId: string; role: string }[]) => {
    const wallet = await prisma.wallet.create({
      data: {
        name: `${name} ${suffix}`,
        monthlyBudget: 1500,
        members: { create: members.map((member) => ({ userId: member.userId, role: member.role })) },
      },
    });
    createdWalletIds.push(wallet.id);
    return wallet;
  };

  const login = async (email: string): Promise<string> => {
    const res = await call('POST', '/api/auth/login', { body: { email, password } });
    assert.equal(res.status, 200, `login for ${email}`);
    const cookie = sessionCookieOf(res.headers);
    assert.ok(cookie, 'login issues the aura_session cookie');
    return cookie!;
  };

  try {
    /* 1. A sole owner of a shared budget cannot leave the household stranded. */
    const blockedOwner = await mkUser('blocked-owner');
    const householdMember = await mkUser('household-member', false);
    const blockedWallet = await mkWallet('Shared Home', [
      { userId: blockedOwner.id, role: 'OWNER' },
      { userId: householdMember.id, role: 'MEMBER' },
    ]);
    await prisma.expense.create({
      data: { walletId: blockedWallet.id, userId: blockedOwner.id, title: 'Groceries', amount: 10 },
    });
    const ownerCookie = await login(blockedOwner.email);

    const missingPassword = await call('DELETE', '/api/auth/me', {
      cookie: ownerCookie,
      body: {},
    });
    assert.equal(missingPassword.status, 400, 'deleting an account with a password needs that password');
    assert.equal(missingPassword.data.error, 'Password confirmation required');

    const wrongPassword = await call('DELETE', '/api/auth/me', {
      cookie: ownerCookie,
      body: { password: 'not-the-password' },
    });
    assert.equal(wrongPassword.status, 400, 'a wrong password never deletes the account');
    assert.equal(wrongPassword.data.error, 'Current password is incorrect');

    const blocked = await call('DELETE', '/api/auth/me', {
      cookie: ownerCookie,
      body: { password },
    });
    assert.equal(blocked.status, 409, 'a sole owner of a shared budget is blocked');
    assert.equal(blocked.data.error, 'Sole owner of a shared budget with other members');
    const blockedBudgets = blocked.data.blockedBudgets as { id: string; name: string }[];
    assert.ok(Array.isArray(blockedBudgets), 'the response names the budgets that block deletion');
    assert.deepEqual(
      blockedBudgets.map((budget) => budget.id),
      [blockedWallet.id]
    );
    assert.equal(blockedBudgets[0].name, blockedWallet.name);
    assert.ok(await prisma.user.findUnique({ where: { id: blockedOwner.id } }), 'the user still exists');
    assert.equal(
      await prisma.expense.count({ where: { walletId: blockedWallet.id, userId: blockedOwner.id } }),
      1,
      'nothing of the blocked account was deleted'
    );
    console.log('✓ Test 1: 409 + named budgets for a sole owner; wrong/missing password changes nothing');

    /* 2. A solo account takes its budgets, credentials and sessions with it. */
    const solo = await mkUser('solo');
    const soloWallet = await mkWallet('Solo Budget', [{ userId: solo.id, role: 'OWNER' }]);
    const soloBucket = await prisma.savingsBucket.create({
      data: { walletId: soloWallet.id, kind: 'GENERAL', name: 'General' },
    });
    await prisma.savingsTransaction.create({
      data: {
        walletId: soloWallet.id,
        bucketId: soloBucket.id,
        userId: solo.id,
        type: 'DEPOSIT',
        amount: 50,
        date: new Date(),
      },
    });
    await prisma.expense.create({
      data: { walletId: soloWallet.id, userId: solo.id, title: 'Solo expense', amount: 5 },
    });
    await prisma.passkey.create({
      data: {
        userId: solo.id,
        credentialId: `credential-${suffix}`,
        publicKey: Buffer.from('key'),
        deviceType: 'singleDevice',
        name: 'Phone',
      },
    });
    await prisma.passwordResetToken.create({
      data: { userId: solo.id, tokenHash: `hash-${suffix}`, expiresAt: new Date(Date.now() + 60_000) },
    });
    const soloCookie = await login(solo.email);

    const soloDelete = await call('DELETE', '/api/auth/me', {
      cookie: soloCookie,
      body: { password },
    });
    assert.equal(soloDelete.status, 200, `solo deletion succeeded (${JSON.stringify(soloDelete.data)})`);
    assert.equal(soloDelete.data.ok, true);
    assert.ok(clearsSessionCookie(soloDelete.headers), 'the session cookie is cleared immediately');
    assert.equal(await prisma.user.findUnique({ where: { id: solo.id } }), null, 'the user row is gone');
    assert.equal(await prisma.wallet.findUnique({ where: { id: soloWallet.id } }), null, 'the solo budget is gone');
    assert.equal(await prisma.expense.count({ where: { walletId: soloWallet.id } }), 0, 'its expenses are gone');
    assert.equal(await prisma.passkey.count({ where: { userId: solo.id } }), 0, 'passkeys are gone');
    assert.equal(await prisma.passwordResetToken.count({ where: { userId: solo.id } }), 0, 'reset tokens are gone');
    assert.equal(await prisma.walletMember.count({ where: { userId: solo.id } }), 0, 'memberships are gone');

    const staleCookie = await call('GET', '/api/auth/me', { cookie: soloCookie });
    assert.equal(staleCookie.status, 401, 'an old session token no longer authenticates');
    console.log('✓ Test 2: solo account deletes budgets, passkeys, reset tokens and revokes the session');

    /* 3. Leaving a shared budget keeps its history, totals and savings balances under "Former member". */
    const householdOwner = await mkUser('shared-owner', false);
    const leaving = await mkUser('leaving-member');
    const sharedWallet = await mkWallet('Shared Household', [
      { userId: householdOwner.id, role: 'OWNER' },
      { userId: leaving.id, role: 'MEMBER' },
    ]);
    const month = '2026-12';
    const expense = await prisma.expense.create({
      data: {
        walletId: sharedWallet.id,
        userId: leaving.id,
        title: 'Former member expense',
        amount: 12.34,
        date: new Date(Date.UTC(2026, 11, 3)),
      },
    });
    const planned = await prisma.plannedExpense.create({
      data: {
        walletId: sharedWallet.id,
        userId: leaving.id,
        title: 'Former member plan',
        amount: 40,
        expectedDate: new Date(Date.UTC(2026, 11, 20)),
      },
    });
    const bucket = await prisma.savingsBucket.create({
      data: { walletId: sharedWallet.id, kind: 'GENERAL', name: 'General' },
    });
    const savingsTx = await prisma.savingsTransaction.create({
      data: {
        walletId: sharedWallet.id,
        bucketId: bucket.id,
        userId: leaving.id,
        type: 'DEPOSIT',
        amount: 40,
        date: new Date(Date.UTC(2026, 11, 1)),
      },
    });
    const bonus = await prisma.monthBonus.create({
      data: { walletId: sharedWallet.id, userId: leaving.id, monthKey: month, amount: 25, label: 'Gift' },
    });
    const activity = await prisma.activityLog.create({
      data: { walletId: sharedWallet.id, userId: leaving.id, action: 'EXPENSE_ADDED', details: '{}' },
    });
    const pendingBill = await prisma.invoiceBill.create({
      data: {
        walletId: sharedWallet.id,
        userId: leaving.id,
        title: 'Former member bill',
        amount: 60,
        dueDate: new Date(Date.UTC(2026, 11, 15)),
      },
    });
    const paidBill = await prisma.invoiceBill.create({
      data: {
        walletId: sharedWallet.id,
        userId: leaving.id,
        title: 'Former member paid bill',
        amount: 30,
        dueDate: new Date(Date.UTC(2026, 9, 5)),
        status: 'PAID',
        paidAt: new Date(Date.UTC(2026, 9, 4)),
        paidByUserId: leaving.id,
      },
    });
    await prisma.passkey.create({
      data: {
        userId: leaving.id,
        credentialId: `credential-leaving-${suffix}`,
        publicKey: Buffer.from('key'),
        deviceType: 'singleDevice',
        name: 'Laptop',
      },
    });
    await prisma.passwordResetToken.create({
      data: { userId: leaving.id, tokenHash: `hash-leaving-${suffix}`, expiresAt: new Date(Date.now() + 60_000) },
    });

    const summaryPath = `/api/wallets/${sharedWallet.id}?month=${month}&today=2026-12-01`;
    const before = await call('GET', summaryPath, { userId: householdOwner.id });
    assert.equal(before.status, 200);
    const beforeMetrics = (before.data.metrics as Json).summary;
    const bucketBalanceBefore = (
      await prisma.savingsTransaction.aggregate({ where: { bucketId: bucket.id }, _sum: { amount: true } })
    )._sum.amount;

    const leave = await call('DELETE', '/api/auth/me', {
      userId: leaving.id,
      body: { password },
    });
    assert.equal(leave.status, 200, `a member leaves (${JSON.stringify(leave.data)})`);
    assert.equal(await prisma.user.findUnique({ where: { id: leaving.id } }), null, 'the user row is gone');
    assert.equal(
      await prisma.walletMember.count({ where: { walletId: sharedWallet.id, userId: leaving.id } }),
      0,
      'the membership is gone'
    );
    assert.equal(await prisma.passkey.count({ where: { userId: leaving.id } }), 0, 'passkeys are gone');
    assert.equal(await prisma.passwordResetToken.count({ where: { userId: leaving.id } }), 0, 'reset tokens are gone');

    const keptExpense = await prisma.expense.findUnique({ where: { id: expense.id } });
    assert.ok(keptExpense, 'the expense stays in the shared budget');
    assert.equal(keptExpense!.userId, null, 'its author is now a former member');
    assert.equal(keptExpense!.amount, 12.34);
    const keptPlanned = await prisma.plannedExpense.findUnique({ where: { id: planned.id } });
    assert.equal(keptPlanned?.userId, null, 'the planned expense keeps its figures with no author');
    assert.equal(keptPlanned?.amount, 40);
    const keptSavings = await prisma.savingsTransaction.findUnique({ where: { id: savingsTx.id } });
    assert.equal(keptSavings?.userId, null, 'the savings ledger entry keeps its amount with no author');
    assert.equal(keptSavings?.amount, 40);
    const keptBonus = await prisma.monthBonus.findUnique({ where: { id: bonus.id } });
    assert.equal(keptBonus?.userId, null, 'the month bonus keeps its amount with no author');
    const keptActivity = await prisma.activityLog.findUnique({ where: { id: activity.id } });
    assert.equal(keptActivity?.userId, null, 'the activity log entry keeps its text with no author');

    const keptPendingBill = await prisma.invoiceBill.findUnique({ where: { id: pendingBill.id } });
    assert.ok(keptPendingBill, 'an unsettled bill the leaver entered is not deleted');
    assert.equal(keptPendingBill!.userId, householdOwner.id, 'the remaining owner keeps the bill');
    const keptPaidBill = await prisma.invoiceBill.findUnique({ where: { id: paidBill.id } });
    assert.ok(keptPaidBill, 'a settled bill the leaver paid is not deleted');
    assert.equal(keptPaidBill!.paidByUserId, null, 'the payer attribution is now a former member');
    assert.equal(keptPaidBill!.userId, householdOwner.id, 'the remaining owner keeps the bill');

    const bucketBalanceAfter = (
      await prisma.savingsTransaction.aggregate({ where: { bucketId: bucket.id }, _sum: { amount: true } })
    )._sum.amount;
    assert.equal(bucketBalanceAfter, bucketBalanceBefore, 'the savings balance is unchanged');
    assert.equal(bucketBalanceAfter, 40);
    const walletMembers = await prisma.walletMember.count({ where: { walletId: sharedWallet.id } });
    assert.equal(walletMembers, 1, 'the owner remains alone in the budget');

    const after = await call('GET', summaryPath, { userId: householdOwner.id });
    assert.equal(after.status, 200);
    const afterMetrics = (after.data.metrics as Json).summary;
    assert.deepEqual(afterMetrics, beforeMetrics, 'every month figure is unchanged after the member left');
    console.log('✓ Test 3: shared history survives under a null author; totals and savings balances unchanged');

    /* 4. The alias route behaves exactly like DELETE /api/auth/me. */
    const aliasUser = await mkUser('alias', false);
    await mkWallet('Alias Budget', [{ userId: aliasUser.id, role: 'OWNER' }]);
    const aliasDelete = await call('DELETE', '/api/account', { userId: aliasUser.id, body: {} });
    assert.equal(aliasDelete.status, 200, 'DELETE /api/account is a working alias');
    assert.equal(await prisma.user.findUnique({ where: { id: aliasUser.id } }), null);
    console.log('✓ Test 4: DELETE /api/account aliases the deletion endpoint');

    /* 5. Anonymous callers cannot delete anything. */
    const anonymous = await call('DELETE', '/api/auth/me', { unauthenticated: true, body: { password } });
    assert.equal(anonymous.status, 401);
    console.log('✓ Test 5: an unauthenticated DELETE is refused');

    console.log('\n🎉 All Account Deletion API tests passed!');
  } finally {
    // deleteMany: the deletion flow already removed most of these rows.
    for (const walletId of createdWalletIds) {
      await prisma.wallet.deleteMany({ where: { id: walletId } });
    }
    for (const email of createdEmails) {
      await prisma.user.deleteMany({ where: { email } });
    }
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('❌ Account Deletion API tests failed:', error);
  process.exit(1);
});
