import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import { ceil2, round2 } from '../src/lib/savings';
import { addMonthsToKey, getCurrentMonthKey } from '../src/lib/month';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function call(
  method: string,
  path: string,
  userId: string | null,
  body?: unknown,
  extraHeaders: Record<string, string> = {}
): Promise<{ status: number; data: Json }> {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(userId ? { 'x-user-id': userId } : {}),
      ...extraHeaders,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : {} };
}

/** A local date `k` months from now, mid-month (never on a month boundary). */
function monthsAhead(k: number): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth() + k, 15, 12, 0, 0);
}

const monthKeyAhead = (k: number) => addMonthsToKey(getCurrentMonthKey(), k);

/**
 * Free-standing goals (#12): create, edit, deposit, move, close with a disposition, the never-auto-close
 * rule, the add-form link, the month figures and the 2.4 export/import round trip.
 */
async function main() {
  try {
    const probe = await fetch(`${BASE_URL}/api/users`, { signal: AbortSignal.timeout(3000) });
    if (!probe.ok && probe.status !== 401) throw new Error(`status ${probe.status}`);
  } catch {
    console.error(`Server at ${BASE_URL} is unreachable. Please ensure the dev server is running on :3000.`);
    process.exit(1);
  }
  console.log('🧪 Goals API test suite (throwaway wallets, removed afterwards)...\n');

  const countAll = async () => ({
    user: await prisma.user.count(),
    wallet: await prisma.wallet.count(),
    expense: await prisma.expense.count(),
    plannedExpense: await prisma.plannedExpense.count(),
    invoiceBill: await prisma.invoiceBill.count(),
    activityLog: await prisma.activityLog.count(),
    savingsBucket: await prisma.savingsBucket.count(),
    savingsTransaction: await prisma.savingsTransaction.count(),
    monthBonus: await prisma.monthBonus.count(),
  });
  const before = await countAll();

  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const userIds: string[] = [];
  const walletIds: string[] = [];

  try {
    const mkUser = async (label: string) => {
      const u = await prisma.user.create({
        data: { name: `Goal ${label} ${suffix}`, email: `goal-${label}-${suffix}@example.com` },
      });
      userIds.push(u.id);
      return u;
    };
    const owner = await mkUser('owner');
    const member = await mkUser('member');
    const viewer = await mkUser('viewer');
    const outsider = await mkUser('outsider');

    const wallet = await prisma.wallet.create({
      data: {
        name: `Goals Test ${suffix}`,
        monthlyBudget: 5000,
        members: {
          create: [
            { userId: owner.id, role: 'OWNER' },
            { userId: member.id, role: 'MEMBER' },
            { userId: viewer.id, role: 'VIEWER' },
          ],
        },
      },
    });
    walletIds.push(wallet.id);
    const otherWallet = await prisma.wallet.create({
      data: { name: `Goals Other ${suffix}`, members: { create: [{ userId: outsider.id, role: 'OWNER' }] } },
    });
    walletIds.push(otherWallet.id);

    const savingsPath = `/api/wallets/${wallet.id}/savings`;
    const walletPath = `/api/wallets/${wallet.id}?month=${monthKeyAhead(0)}`;
    const targetMonth = monthKeyAhead(3);
    const holidaysName = `Διακοπές ${suffix}`;

    // 1. MEMBER creates a free-standing goal directly
    const created = await call('POST', savingsPath, member.id, {
      name: holidaysName,
      targetAmount: 1000,
      targetMonth,
    });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const holidaysId: string = created.data.bucket.id;
    assert.equal(created.data.bucket.kind, 'GOAL');
    assert.equal(created.data.bucket.targetAmount, 1000);
    assert.equal(created.data.bucket.targetMonth, targetMonth);
    assert.equal(created.data.bucket.status, 'ACTIVE');
    console.log('✓ 1. MEMBER creates a goal directly (target amount + target month)');

    // 2. overview: free-standing, suggested (target − saved) ÷ months left
    const g1 = await call('GET', savingsPath, viewer.id);
    assert.equal(g1.status, 200, JSON.stringify(g1.data));
    const holidays = g1.data.buckets.find((b: Json) => b.id === holidaysId);
    assert.equal(holidays.isFreeStanding, true);
    assert.equal(holidays.target, 1000);
    assert.equal(holidays.balance, 0);
    assert.equal(holidays.monthsLeft, 3);
    assert.equal(holidays.contributionDue, ceil2(1000 / 3), 'suggested = 1000 / 3, rounded up');
    assert.equal(holidays.savingsDue, ceil2(1000 / 3));
    assert.deepEqual(holidays.expenses, []);
    console.log('✓ 2. overview shows progress and this month’s suggested amount');

    // 3. the month summary counts the goal amount as still to pay this month
    const w1 = await call('GET', walletPath, owner.id);
    assert.equal(w1.status, 200, JSON.stringify(w1.data));
    const goalDue = ceil2(1000 / 3);
    assert.equal(w1.data.metrics.savings.savingsDue, goalDue);
    assert.ok(w1.data.metrics.projection.committedTotal >= goalDue, 'committed total includes the goal');
    assert.equal(
      w1.data.metrics.summary.freeToSpend,
      round2(5000 - w1.data.metrics.projection.committedTotal),
      'free to spend accounts for the goal'
    );
    console.log('✓ 3. month summary / Month page include the goal amount due this month');

    // 4. permissions and validation
    assert.equal((await call('POST', savingsPath, viewer.id, { name: 'X' })).status, 403);
    assert.equal((await call('POST', savingsPath, outsider.id, { name: 'X' })).status, 403);
    assert.equal(
      (await call('POST', savingsPath, null, { name: 'X' }, { 'x-auth-mode': 'normal' })).status,
      401
    );
    for (const [body, label] of [
      [{ name: '   ' }, 'blank name'],
      [{ name: 'x'.repeat(61) }, 'long name'],
      [{ name: 'X', targetAmount: 0 }, 'zero target'],
      [{ name: 'X', targetAmount: -5 }, 'negative target'],
      [{ name: 'X', targetAmount: 'abc' }, 'non-numeric target'],
      [{ name: 'X', targetAmount: 100, targetMonth: '2026-13' }, 'bad month'],
      [{ name: 'X', targetAmount: 100, targetMonth: monthKeyAhead(-1) }, 'past month'],
      [{ name: 'X', targetMonth: monthKeyAhead(2) }, 'month without amount'],
      [{ name: 'X', color: 'red' }, 'bad colour'],
    ] as const) {
      const r = await call('POST', savingsPath, owner.id, body);
      assert.equal(r.status, 400, `${label}: ${r.status} ${JSON.stringify(r.data)}`);
    }
    console.log('✓ 4. VIEWER/outsider 403, unauthenticated 401, invalid goals 400');

    // 5. edit: rename and change the target; the suggestion follows
    const renamed = await call('PATCH', `/api/savings/${holidaysId}`, member.id, { name: `  ${holidaysName} 2027  ` });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.data));
    assert.equal(renamed.data.bucket.name, `${holidaysName} 2027`);
    assert.equal(renamed.data.bucket.targetAmount, 1000, 'rename keeps the target');
    const retargeted = await call('PATCH', `/api/savings/${holidaysId}`, owner.id, { targetAmount: 600 });
    assert.equal(retargeted.status, 200, JSON.stringify(retargeted.data));
    assert.equal(retargeted.data.bucket.targetAmount, 600);
    const g2 = await call('GET', savingsPath, owner.id);
    const holidays2 = g2.data.buckets.find((b: Json) => b.id === holidaysId);
    assert.equal(holidays2.contributionDue, 200, '600 / 3');
    for (const [body, status, label] of [
      [{ targetAmount: 0 }, 400, 'zero target'],
      [{ targetMonth: '2026-13' }, 400, 'bad month'],
      [{ targetMonth: monthKeyAhead(-2) }, 400, 'past month'],
      [{}, 400, 'nothing to update'],
    ] as const) {
      const r = await call('PATCH', `/api/savings/${holidaysId}`, owner.id, body);
      assert.equal(r.status, status, `${label}: ${r.status} ${JSON.stringify(r.data)}`);
    }
    assert.equal((await call('PATCH', `/api/savings/${holidaysId}`, viewer.id, { name: 'X' })).status, 403);
    console.log('✓ 5. rename and retarget; validation and permissions');

    // 6. deposit from the month's budget satisfies the goal, without creating an Expense
    const expensesBefore = await prisma.expense.count({ where: { walletId: wallet.id } });
    const dep = await call('POST', `/api/savings/${holidaysId}/deposit`, member.id, { amount: 200 });
    assert.equal(dep.status, 201, JSON.stringify(dep.data));
    const g3 = await call('GET', savingsPath, owner.id);
    const holidays3 = g3.data.buckets.find((b: Json) => b.id === holidaysId);
    assert.equal(holidays3.savingsDue, 0, 'this month is satisfied');
    assert.equal(holidays3.balance, 200);
    assert.equal(await prisma.expense.count({ where: { walletId: wallet.id } }), expensesBefore, 'no Expense rows');
    const w2 = await call('GET', walletPath, owner.id);
    assert.equal(w2.data.metrics.savings.deposited, 200);
    assert.equal(w2.data.metrics.savings.savingsDue, 0);
    console.log('✓ 6. deposit satisfies the month and is not an expense');

    // 7. a second goal and a move between goals (budget-neutral)
    const gifts = await call('POST', savingsPath, owner.id, {
      name: `Δώρα ${suffix}`,
      targetAmount: 300,
      targetMonth: monthKeyAhead(2),
    });
    assert.equal(gifts.status, 201, JSON.stringify(gifts.data));
    const giftsId: string = gifts.data.bucket.id;
    const budgetBefore = (await call('GET', walletPath, owner.id)).data.metrics;
    const move = await call('POST', `/api/savings/${holidaysId}/transfer`, member.id, {
      toBucketId: giftsId,
      amount: 100,
    });
    assert.equal(move.status, 201, JSON.stringify(move.data));
    const budgetAfter = (await call('GET', walletPath, owner.id)).data.metrics;
    assert.equal(budgetAfter.remainingBudget, budgetBefore.remainingBudget, 'transfers do not touch the budget');
    assert.equal(budgetAfter.savings.deposited, budgetBefore.savings.deposited);
    const g4 = await call('GET', savingsPath, owner.id);
    assert.equal(g4.data.buckets.find((b: Json) => b.id === holidaysId).balance, 100);
    assert.equal(g4.data.buckets.find((b: Json) => b.id === giftsId).balance, 100);
    console.log('✓ 7. move money between goals is budget-neutral');

    // 8. closing with a balance needs a destination (the existing disposition rule)
    const noDisp = await call('POST', `/api/savings/${holidaysId}/close`, owner.id, {});
    assert.equal(noDisp.status, 409, JSON.stringify(noDisp.data));
    assert.equal(noDisp.data.error, 'Disposition required');
    assert.equal(noDisp.data.leftover, 100);
    const stillOpen = await prisma.savingsBucket.findUnique({ where: { id: holidaysId } });
    assert.equal(stillOpen?.status, 'ACTIVE', 'rolled back');
    const toGifts = await call('POST', `/api/savings/${holidaysId}/close`, owner.id, {
      disposition: { type: 'BUCKET', targetBucketId: giftsId },
    });
    assert.equal(toGifts.status, 200, JSON.stringify(toGifts.data));
    assert.equal(toGifts.data.closed, true);
    assert.equal(toGifts.data.movedTo, giftsId);
    assert.equal((await prisma.savingsBucket.findUnique({ where: { id: holidaysId } }))?.status, 'CLOSED');
    const g5 = await call('GET', savingsPath, owner.id);
    assert.equal(g5.data.buckets.find((b: Json) => b.id === giftsId).balance, 200);
    assert.ok(g5.data.closedBuckets.some((b: Json) => b.id === holidaysId), 'listed as completed');
    assert.equal((await call('POST', `/api/savings/${holidaysId}/close`, owner.id, {})).status, 409, 'already closed');
    assert.equal((await call('PATCH', `/api/savings/${holidaysId}`, owner.id, { targetAmount: 900 })).status, 409, 'closed goal not editable');
    console.log('✓ 8. closing a goal with money needs a destination; then it is completed');

    // 9. General cannot be a goal; a goal still saving for a payment cannot be closed
    const overview = await call('GET', savingsPath, owner.id);
    const generalId: string = overview.data.general.id;
    assert.equal((await call('POST', `/api/savings/${generalId}/close`, owner.id, {})).status, 400);
    assert.equal(
      (await call('PATCH', `/api/savings/${generalId}`, owner.id, { targetAmount: 100 })).status,
      400,
      'General has no target'
    );
    const linkedGoal = await call('POST', savingsPath, owner.id, {
      name: `Δώρα 2 ${suffix}`,
      targetAmount: 500,
      targetMonth: monthKeyAhead(4),
    });
    const linkedGoalId: string = linkedGoal.data.bucket.id;
    const future = await prisma.plannedExpense.create({
      data: { walletId: wallet.id, userId: owner.id, title: `Τηλέφωνο ${suffix}`, amount: 400, expectedDate: monthsAhead(2) },
    });
    const link = await call('POST', `/api/planned-expenses/${future.id}/savings`, owner.id, { bucketId: linkedGoalId });
    assert.equal(link.status, 200, JSON.stringify(link.data));
    const closeBusy = await call('POST', `/api/savings/${linkedGoalId}/close`, owner.id, {});
    assert.equal(closeBusy.status, 409, JSON.stringify(closeBusy.data));
    assert.equal(closeBusy.data.error, 'This goal is still saving for a payment');
    console.log('✓ 9. General cannot close or carry a target; a goal with a pending payment cannot close');

    // 10. a goal with a target never auto-closes when its last linked payment goes away
    const unlink = await call('DELETE', `/api/planned-expenses/${future.id}/savings`, owner.id, {});
    assert.equal(unlink.status, 200, JSON.stringify(unlink.data));
    assert.equal(unlink.data.bucketClosed, false, 'a target goal stays open');
    const afterUnlink = await prisma.savingsBucket.findUnique({ where: { id: linkedGoalId } });
    assert.equal(afterUnlink?.status, 'ACTIVE');
    const g6 = await call('GET', savingsPath, owner.id);
    const linkedView = g6.data.buckets.find((b: Json) => b.id === linkedGoalId);
    assert.equal(linkedView.isFreeStanding, true, 'it is free-standing again');
    assert.equal(linkedView.contributionDue, ceil2(500 / 4), '500 / 4 months left');
    console.log('✓ 10. a target goal never auto-closes when its last payment is unlinked');

    // 11. add form: create a future payment, then link it to a new goal or an existing one
    const planned = await call('POST', '/api/planned-expenses', owner.id, {
      walletId: wallet.id,
      title: `Ταξίδι ${suffix}`,
      amount: 900,
      expectedDate: `${monthsAhead(3).getFullYear()}-${String(monthsAhead(3).getMonth() + 1).padStart(2, '0')}-10`,
    });
    assert.equal(planned.status, 201, JSON.stringify(planned.data));
    const plannedId: string = planned.data.plannedExpense.id;
    const linkNew = await call('POST', `/api/planned-expenses/${plannedId}/savings`, owner.id, {
      newBucket: { name: `Ταξίδι στόχος ${suffix}` },
    });
    assert.equal(linkNew.status, 200, JSON.stringify(linkNew.data));
    const linkedBucketId: string = linkNew.data.bucket.id;
    const g7 = await call('GET', savingsPath, owner.id);
    const linkedBucket = g7.data.buckets.find((b: Json) => b.id === linkedBucketId);
    assert.equal(linkedBucket.isFreeStanding, false, 'a linked goal keeps the per-expense rule');
    assert.equal(linkedBucket.target, 900);
    assert.equal(linkedBucket.contributionDue, 300, '900 / 3, the per-expense rule');
    const planned2 = await call('POST', '/api/planned-expenses', owner.id, {
      walletId: wallet.id,
      title: `Ταξίδι 2 ${suffix}`,
      amount: 400,
      expectedDate: `${monthsAhead(2).getFullYear()}-${String(monthsAhead(2).getMonth() + 1).padStart(2, '0')}-10`,
    });
    const linkExisting = await call('POST', `/api/planned-expenses/${planned2.data.plannedExpense.id}/savings`, owner.id, {
      bucketId: linkedGoalId,
    });
    assert.equal(linkExisting.status, 200, JSON.stringify(linkExisting.data));
    const g8 = await call('GET', savingsPath, owner.id);
    const nowLinked = g8.data.buckets.find((b: Json) => b.id === linkedGoalId);
    assert.equal(nowLinked.isFreeStanding, false, 'picking a goal turns it into a linked goal');
    assert.equal(nowLinked.contributionDue, 200, '400 / 2');
    console.log('✓ 11. the add form links a future payment to a new goal or an existing one');

    // 12. export 2.4 round-trips the goal fields; an older 2.3 file still imports
    const exported = await call('GET', `/api/wallets/${wallet.id}/export`, owner.id);
    assert.equal(exported.status, 200);
    assert.equal(exported.data.version, '2.4');
    const exportedGifts = exported.data.savingsBuckets.find((b: Json) => b.ref === giftsId);
    assert.equal(exportedGifts.targetAmount, 300);
    assert.equal(exportedGifts.targetMonth, monthKeyAhead(2));

    const copyWallet = await prisma.wallet.create({
      data: { name: `Goals Copy ${suffix}`, monthlyBudget: 5000, members: { create: [{ userId: owner.id, role: 'OWNER' }] } },
    });
    walletIds.push(copyWallet.id);
    const imported = await call('POST', `/api/wallets/${copyWallet.id}/import`, owner.id, exported.data);
    assert.equal(imported.status, 200, JSON.stringify(imported.data));
    const copySavings = await call('GET', `/api/wallets/${copyWallet.id}/savings`, owner.id);
    assert.equal(copySavings.status, 200, JSON.stringify(copySavings.data));
    const importedGifts = copySavings.data.buckets.find((b: Json) => b.name === `Δώρα ${suffix}`);
    assert.equal(importedGifts.targetAmount, 300, 'target amount round-trips');
    assert.equal(importedGifts.targetMonth, monthKeyAhead(2), 'target month round-trips');
    assert.equal(importedGifts.isFreeStanding, true, 'a free-standing goal stays open after import');

    const legacy = JSON.parse(JSON.stringify(exported.data));
    legacy.version = '2.3';
    legacy.savingsBuckets = legacy.savingsBuckets.map((b: Json) => {
      const { targetAmount: _a, targetMonth: _m, ...rest } = b; // eslint-disable-line @typescript-eslint/no-unused-vars
      return rest;
    });
    const legacyWallet = await prisma.wallet.create({
      data: { name: `Goals Legacy ${suffix}`, monthlyBudget: 5000, members: { create: [{ userId: owner.id, role: 'OWNER' }] } },
    });
    walletIds.push(legacyWallet.id);
    const legacyImport = await call('POST', `/api/wallets/${legacyWallet.id}/import`, owner.id, legacy);
    assert.equal(legacyImport.status, 200, JSON.stringify(legacyImport.data));
    const legacySavings = await call('GET', `/api/wallets/${legacyWallet.id}/savings`, owner.id);
    assert.equal(legacySavings.status, 200);
    console.log('✓ 12. export 2.4 round-trips goals; a 2.3 file still imports');

    // 13. activity log records the goal lifecycle
    const actions = new Set(
      (await prisma.activityLog.findMany({ where: { walletId: wallet.id }, select: { action: true } })).map((l) => l.action)
    );
    for (const action of ['SAVINGS_BUCKET_CREATED', 'SAVINGS_GOAL_UPDATED', 'SAVINGS_BUCKET_CLOSED', 'SAVINGS_DEPOSIT']) {
      assert.ok(actions.has(action), `missing activity ${action}`);
    }
    console.log('✓ 13. activity log records create/edit/close/deposit');

    // 14. A goal created directly without a target is free-standing: renaming never asks where its
    // money goes, and an export/import keeps it open (review item 1).
    const plain = await call('POST', savingsPath, member.id, { name: `Ταξίδι πλάνο ${suffix}` });
    assert.equal(plain.status, 201, JSON.stringify(plain.data));
    const plainId: string = plain.data.bucket.id;
    assert.equal(plain.data.bucket.targetAmount, null);
    assert.equal((await call('POST', `/api/savings/${plainId}/deposit`, member.id, { amount: 100 })).status, 201);
    const renamedPlain = await call('PATCH', `/api/savings/${plainId}`, member.id, { name: `Ταξίδι ${suffix}` });
    assert.equal(renamedPlain.status, 200, JSON.stringify(renamedPlain.data));
    assert.equal(renamedPlain.data.bucket.status, 'ACTIVE', 'a plain goal stays open when renamed');
    assert.equal(renamedPlain.data.bucketClosed, false, 'no disposition is asked for a plain goal');
    assert.equal(renamedPlain.data.bucket.targetAmount, null, 'the target stays optional');
    const plainView = (await call('GET', savingsPath, owner.id)).data.buckets.find((b: Json) => b.id === plainId);
    assert.equal(plainView.balance, 100, 'its money stays in the goal');

    const exportWithPlain = await call('GET', `/api/wallets/${wallet.id}/export`, owner.id);
    const plainCopy = await prisma.wallet.create({
      data: { name: `Goals Plain ${suffix}`, monthlyBudget: 5000, members: { create: [{ userId: owner.id, role: 'OWNER' }] } },
    });
    walletIds.push(plainCopy.id);
    const plainImport = await call('POST', `/api/wallets/${plainCopy.id}/import`, owner.id, exportWithPlain.data);
    assert.equal(plainImport.status, 200, JSON.stringify(plainImport.data));
    const plainCopySavings = await call('GET', `/api/wallets/${plainCopy.id}/savings`, owner.id);
    const importedPlain = plainCopySavings.data.buckets.find((b: Json) => b.name === `Ταξίδι ${suffix}`);
    assert.ok(importedPlain, 'a plain goal survives the import as an active goal');
    assert.equal(importedPlain.balance, 100, 'with its money');
    console.log('✓ 14. a goal created directly stays open (target optional) and imports open');
  } finally {
    await prisma.wallet.deleteMany({ where: { id: { in: walletIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    const after = await countAll();
    assert.deepEqual(after, before, 'throwaway data removed; pre-existing row counts unchanged');
    await prisma.$disconnect();
  }
  console.log('\n✅ All goal API tests passed; row counts restored.');
}

main().catch(async (err) => {
  console.error('❌ Goals API test failed:', err);
  await prisma.$disconnect();
  process.exit(1);
});
