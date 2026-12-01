import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import {
  addDaysToCalendarDateKey,
  toCalendarDate,
  userTodayCalendarDateKey,
  monthKeyOfCalendarDate,
} from '../src/lib/calendar-date';

/*
 * /api/payments (and the same model on /api/wallets/[id]) exposes every unsettled bill,
 * subscription and pending planned expense of a shared budget. Runs against the dev server:
 * BASE_URL defaults to http://localhost:3000, set it to the agent's own port.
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

  const wallet = await prisma.wallet.findFirst({
    where: { name: 'Household & Living' },
    include: {
      members: { where: { role: 'OWNER' }, include: { user: true } },
      categories: true,
    },
  });
  if (!wallet || wallet.members.length === 0) {
    console.error('Wallet "Household & Living" or its OWNER member not found. Skipping.');
    process.exit(1);
  }
  const owner = wallet.members[0].user;
  const today = userTodayCalendarDateKey();
  const month = monthKeyOfCalendarDate(today);
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;

  let viewerUser: { id: string } | null = null;
  let viewerMembership: { id: string } | null = null;
  const invoiceIds: string[] = [];
  const plannedIds: string[] = [];

  const asOwner = () => ({ 'x-user-id': owner.id } as Record<string, string>);
  const getPayments = (query: string, headers: Record<string, string> = asOwner()) =>
    fetch(`${BASE_URL}/api/payments?${query}`, { headers, cache: 'no-store' });

  try {
    viewerUser = await prisma.user.create({
      data: { name: `Temp Viewer ${suffix}`, email: `payments-viewer-${suffix}@example.com` },
    });
    viewerMembership = await prisma.walletMember.create({
      data: { walletId: wallet.id, userId: viewerUser.id, role: 'VIEWER' },
    });

    // One overdue bill, one due-soon subscription, one future planned expense, plus settled rows.
    const overdueBill = await prisma.invoiceBill.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        categoryId: wallet.categories[0]?.id ?? null,
        title: `Overdue bill ${suffix}`,
        amount: 45.5,
        type: 'BILL',
        dueDate: toCalendarDate(addDaysToCalendarDateKey(today, -3)),
        status: 'PENDING',
      },
    });
    const subscription = await prisma.invoiceBill.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        title: `Streaming ${suffix}`,
        amount: 12,
        type: 'SUBSCRIPTION',
        dueDate: toCalendarDate(addDaysToCalendarDateKey(today, 5)),
        status: 'PENDING',
        isRecurring: true,
        recurrenceInterval: 'MONTHLY',
      },
    });
    const paidBill = await prisma.invoiceBill.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        title: `Paid bill ${suffix}`,
        amount: 30,
        type: 'BILL',
        dueDate: toCalendarDate(addDaysToCalendarDateKey(today, 2)),
        status: 'PAID',
      },
    });
    const planned = await prisma.plannedExpense.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        title: `Planned cost ${suffix}`,
        amount: 80,
        expectedDate: toCalendarDate(addDaysToCalendarDateKey(today, 10)),
        status: 'PENDING',
      },
    });
    const realized = await prisma.plannedExpense.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        title: `Realized cost ${suffix}`,
        amount: 20,
        expectedDate: toCalendarDate(addDaysToCalendarDateKey(today, 4)),
        status: 'REALIZED',
      },
    });
    invoiceIds.push(overdueBill.id, subscription.id, paidBill.id);
    plannedIds.push(planned.id, realized.id);

    // --- Exposure: one shape, unsettled rows only, role and settle flag for the client ---
    const res = await getPayments(`walletId=${wallet.id}&today=${today}&month=${month}&view=month`);
    assert.equal(res.status, 200, `payments GET returned ${res.status}`);
    const body = await res.json();
    assert.equal(body.walletId, wallet.id);
    assert.equal(body.today, today);
    assert.equal(body.month, month);
    assert.equal(body.view, 'month');
    assert.equal(body.userRole, 'OWNER');
    assert.equal(body.canSettle, true);
    assert.equal(body.currency, wallet.currency);
    assert.ok(body.summary && typeof body.summary.monthCount === 'number');

    const byId = new Map<string, Record<string, unknown>>(body.items.map((item: Record<string, unknown>) => [item.id, item]));
    assert.ok(byId.has(overdueBill.id), 'the overdue bill is in the month view');
    assert.ok(byId.has(subscription.id), 'the subscription is in this month (due soon)');
    assert.ok(byId.has(planned.id), 'the pending planned expense is merged in');
    assert.equal(byId.has(paidBill.id), false, 'paid bills are not upcoming');
    assert.equal(byId.has(realized.id), false, 'realized planned expenses are not upcoming');

    const overdueRow = byId.get(overdueBill.id)!;
    assert.equal(overdueRow.source, 'BILL');
    assert.equal(overdueRow.overdue, true);
    assert.equal(overdueRow.dueDate, addDaysToCalendarDateKey(today, -3));
    assert.equal(typeof overdueRow.key, 'string');
    const subscriptionRow = byId.get(subscription.id)!;
    assert.equal(subscriptionRow.source, 'SUBSCRIPTION');
    assert.equal(subscriptionRow.repeatInterval, 'MONTHLY');
    assert.equal(subscriptionRow.dueSoon, true, 'due in 5 days is due soon');
    const plannedRow = byId.get(planned.id)!;
    assert.equal(plannedRow.source, 'PLANNED');
    assert.equal(plannedRow.repeatInterval, null);
    console.log('✓ Test 1: /api/payments merges unsettled bills, subscriptions and planned expenses');

    // --- Views: the same model, filtered ---
    const overdueRes = await getPayments(`walletId=${wallet.id}&today=${today}&month=${month}&view=overdue`);
    assert.equal(overdueRes.status, 200);
    const overdueBody = await overdueRes.json();
    assert.equal(overdueBody.view, 'overdue');
    assert.ok(overdueBody.items.some((item: { id: string }) => item.id === overdueBill.id));
    assert.equal(overdueBody.items.some((item: { id: string }) => item.id === planned.id), false);

    const repeatingRes = await getPayments(`walletId=${wallet.id}&today=${today}&month=${month}&view=repeating`);
    assert.equal(repeatingRes.status, 200);
    const repeatingBody = await repeatingRes.json();
    assert.equal(repeatingBody.view, 'repeating');
    assert.ok(repeatingBody.items.some((item: { id: string }) => item.id === subscription.id));
    assert.equal(repeatingBody.items.some((item: { id: string }) => item.id === overdueBill.id), false);
    assert.ok(repeatingBody.summary.monthlyRepeatingCost >= 12, 'the repeating monthly cost includes the subscription');
    console.log('✓ Test 2: view=overdue / view=repeating return the matching filter');

    // --- The wallet response carries the same model, so the bell badge cannot drift ---
    const walletRes = await fetch(`${BASE_URL}/api/wallets/${wallet.id}?today=${today}&month=${month}`, {
      headers: asOwner(),
      cache: 'no-store',
    });
    assert.equal(walletRes.status, 200);
    const walletData = await walletRes.json();
    assert.ok(walletData.upcomingPayments, 'the wallet response exposes upcomingPayments');
    assert.equal(walletData.upcomingPayments.today, today);
    assert.equal(walletData.upcomingPayments.summary.badgeCount, body.summary.badgeCount);
    assert.ok(walletData.upcomingPayments.items.some((item: { id: string }) => item.id === overdueBill.id));
    console.log('✓ Test 3: the wallet endpoint exposes the same upcoming-payments model for the badge');

    // --- Viewers read the list but cannot settle; non-members cannot read it at all ---
    const viewerRes = await getPayments(`walletId=${wallet.id}&today=${today}`, { 'x-user-id': viewerUser.id });
    assert.equal(viewerRes.status, 200);
    const viewerBody = await viewerRes.json();
    assert.equal(viewerBody.userRole, 'VIEWER');
    assert.equal(viewerBody.canSettle, false);
    assert.ok(viewerBody.items.length > 0, 'viewers still see the list');

    const stranger = await prisma.user.create({
      data: { name: `Temp Stranger ${suffix}`, email: `payments-stranger-${suffix}@example.com` },
    });
    const strangerRes = await getPayments(`walletId=${wallet.id}&today=${today}`, { 'x-user-id': stranger.id });
    assert.equal(strangerRes.status, 403, 'a non-member cannot read the payments');
    await prisma.user.delete({ where: { id: stranger.id } });
    console.log('✓ Test 4: viewers get the list with canSettle=false; non-members get 403');

    // --- Validation and auth ---
    const missingWallet = await getPayments(`today=${today}`);
    assert.equal(missingWallet.status, 400);
    const unauthenticated = await getPayments(`walletId=${wallet.id}&today=${today}`, { 'x-auth-mode': 'normal' });
    assert.equal(unauthenticated.status, 401);
    console.log('✓ Test 5: missing walletId is 400 and no session in normal mode is 401');

    // --- Old surfaces permanently redirect to the matching filter ---
    for (const [path, view] of [
      ['/alerts', 'overdue'],
      ['/recurring', 'repeating'],
    ] as const) {
      const redirect = await fetch(`${BASE_URL}${path}`, { redirect: 'manual', cache: 'no-store' });
      assert.ok(
        redirect.status === 308 || redirect.status === 301,
        `${path} should permanently redirect (got ${redirect.status})`
      );
      const location = redirect.headers.get('location') ?? '';
      assert.equal(new URL(location, BASE_URL).pathname, '/payments', `${path} → Payments`);
      assert.equal(new URL(location, BASE_URL).searchParams.get('view'), view, `${path} → ?view=${view}`);
    }
    console.log('✓ Test 6: /alerts and /recurring permanently redirect to /payments with the matching filter');

    console.log('\n🎉 ALL PAYMENTS API TESTS PASSED SUCCESSFULLY!\n');
  } catch (err) {
    console.error('❌ Test failed:', err);
    process.exitCode = 1;
  } finally {
    // Only this test's rows; never touch seed data or prisma/dev.db.
    if (plannedIds.length) await prisma.plannedExpense.deleteMany({ where: { id: { in: plannedIds } } });
    if (invoiceIds.length) await prisma.invoiceBill.deleteMany({ where: { id: { in: invoiceIds } } });
    if (viewerMembership) await prisma.walletMember.delete({ where: { id: viewerMembership.id } });
    if (viewerUser) await prisma.user.delete({ where: { id: viewerUser.id } });
  }
}

main();
