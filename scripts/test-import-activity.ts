import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import { prisma } from '../src/lib/prisma';
import { POST as importRoute } from '../src/app/api/wallets/[id]/import/route';
import { renderActivityDetails } from '../src/lib/activity-log';
import { en } from '../src/lib/i18n/dictionaries/en';
import { el } from '../src/lib/i18n/dictionaries/el';

/*
 * Importing an activity log written by someone who is not a member carries the author's name.
 * Details are JSON ({ key, params }) for entries written after the words sweep, so the name must
 * become a `by` parameter (JSON stays valid) and render as "(by X)" / "(από X)" — never as raw JSON
 * with " (by X)" glued on the end (review item 4).
 */
async function main() {
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const userIds: string[] = [];
  const walletIds: string[] = [];

  try {
    const owner = await prisma.user.create({
      data: { name: `Import Owner ${suffix}`, email: `import-owner-${suffix}@example.com` },
    });
    userIds.push(owner.id);
    const wallet = await prisma.wallet.create({
      data: {
        name: `Import Activity ${suffix}`,
        members: { create: [{ userId: owner.id, role: 'OWNER' }] },
      },
    });
    walletIds.push(wallet.id);

    const payload = {
      version: '2.4',
      categories: [],
      expenses: [],
      invoices: [],
      plannedExpenses: [],
      savingsBuckets: [],
      savingsTransactions: [],
      monthBonuses: [],
      activityLogs: [
        {
          action: 'EXPENSE_ADDED',
          details: JSON.stringify({
            key: 'EXPENSE_ADDED',
            params: { user: 'Old Member', title: 'Καφές', amount: '3.50' },
          }),
          timestamp: '2026-11-01T10:00:00.000Z',
          userName: 'Departed Member',
          userEmail: `departed-${suffix}@example.com`,
        },
        {
          action: 'WALLET_CREATED',
          details: 'Created new wallet "Home"',
          timestamp: '2026-11-02T10:00:00.000Z',
          userName: 'Departed Member',
          userEmail: `departed-${suffix}@example.com`,
        },
      ],
    };

    const res = await importRoute(
      new NextRequest(`http://localhost:3000/api/wallets/${wallet.id}/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-user-id': owner.id, 'x-auth-mode': 'mock' },
        body: JSON.stringify(payload),
      }),
      { params: Promise.resolve({ id: wallet.id }) }
    );
    assert.equal(res.status, 200, 'import succeeds');
    assert.equal((await res.json()).imported.history, 2);

    const logs = await prisma.activityLog.findMany({
      where: { walletId: wallet.id },
      orderBy: { timestamp: 'asc' },
    });
    const structured = logs.find((log) => log.action === 'EXPENSE_ADDED')!;
    const plain = logs.find((log) => log.action === 'WALLET_CREATED')!;

    // Structured details stay parseable JSON, with the author as a parameter.
    const parsed = JSON.parse(structured.details) as { key: string; params?: Record<string, unknown> };
    assert.equal(parsed.key, 'EXPENSE_ADDED');
    assert.equal(parsed.params?.by, 'Departed Member', 'the author becomes a by parameter');
    assert.ok(!structured.details.includes(' (by '), 'no suffix is glued onto the JSON');

    const renderedEn = renderActivityDetails(structured.details, en);
    const renderedEl = renderActivityDetails(structured.details, el);
    assert.ok(renderedEn.endsWith('(by Departed Member)'), `English rendering: ${renderedEn}`);
    assert.ok(renderedEl.endsWith('(από Departed Member)'), `Greek rendering: ${renderedEl}`);
    assert.ok(!renderedEn.startsWith('{'), 'structured details are never shown as raw JSON');

    // Legacy plain strings keep the old suffix.
    assert.equal(plain.details, 'Created new wallet "Home" (by Departed Member)');

    console.log('✓ import keeps structured activity details valid and shows the outside author');
  } finally {
    await prisma.activityLog.deleteMany({ where: { walletId: { in: walletIds } } });
    await prisma.walletMember.deleteMany({ where: { walletId: { in: walletIds } } });
    await prisma.wallet.deleteMany({ where: { id: { in: walletIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.$disconnect();
  }
}

main().catch(async (error) => {
  console.error('❌ Import activity test failed:', error);
  await prisma.$disconnect();
  process.exit(1);
});
