import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';

/*
 * Undo of Εξόφληση: POST /api/invoices/[id]/unpay and POST /api/planned-expenses/[id]/unrealize.
 * Needs the dev server (BASE_URL, default :3000) running against the same database.
 */
async function main() {
  const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3000';
  try {
    const probe = await fetch(`${BASE_URL}/api/users`, { signal: AbortSignal.timeout(3000) });
    if (!probe.ok && probe.status !== 401) throw new Error(`status ${probe.status}`);
  } catch {
    console.error(`Server at ${BASE_URL} is unreachable. Please ensure the dev server is running.`);
    process.exit(1);
  }

  const wallet = await prisma.wallet.findFirst({
    where: { name: 'Household & Living' },
    include: { members: { where: { role: 'OWNER' }, include: { user: true } }, categories: true },
  });
  if (!wallet || wallet.members.length === 0 || wallet.categories.length === 0) {
    console.error('Wallet "Household & Living", its OWNER or categories not found.');
    process.exit(1);
  }
  const owner = wallet.members[0].user;
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
  const createdUserIds: string[] = [];
  const invoiceIds: string[] = [];
  const plannedIds: string[] = [];
  const bucketIds: string[] = [];
  const seriesIds: string[] = [];

  const call = (path: string, userId: string, body?: unknown) =>
    fetch(`${BASE_URL}${path}`, {
      method: 'POST',
      headers: { 'x-user-id': userId, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });

  const makeInvoice = async (over: Record<string, unknown> = {}) => {
    const inv = await prisma.invoiceBill.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        categoryId: wallet.categories[0].id,
        title: `Unpay ${suffix} ${invoiceIds.length}`,
        amount: 33.5,
        dueDate: new Date('2031-03-10T00:00:00Z'),
        status: 'PENDING',
        type: 'BILL',
        ...over,
      },
    });
    invoiceIds.push(inv.id);
    return inv;
  };

  try {
    const viewer = await prisma.user.create({ data: { name: `Unpay Viewer ${suffix}`, email: `unpay-v-${suffix}@example.com` } });
    const outsider = await prisma.user.create({ data: { name: `Unpay Out ${suffix}`, email: `unpay-o-${suffix}@example.com` } });
    createdUserIds.push(viewer.id, outsider.id);
    await prisma.walletMember.create({ data: { walletId: wallet.id, userId: viewer.id, role: 'VIEWER' } });

    console.log('1. Auth and state guards...');
    const settled = await makeInvoice();
    assert.equal((await call(`/api/invoices/${settled.id}/pay`, owner.id)).status, 200);
    assert.equal((await call(`/api/invoices/${settled.id}/unpay`, viewer.id)).status, 403, 'VIEWER');
    assert.equal((await call(`/api/invoices/${settled.id}/unpay`, outsider.id)).status, 403, 'non-member');
    assert.equal((await call(`/api/invoices/nope-${suffix}/unpay`, owner.id)).status, 404, 'unknown id');
    const pending = await makeInvoice();
    assert.equal((await call(`/api/invoices/${pending.id}/unpay`, owner.id)).status, 409, 'not settled -> 409');
    assert.equal(await prisma.expense.count({ where: { invoiceId: settled.id } }), 1, 'rejected calls change nothing');

    console.log('2. One-off bill: unpay removes the linked expense and re-opens the bill...');
    const res = await call(`/api/invoices/${settled.id}/unpay`, owner.id);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.invoice.status, 'PENDING');
    assert.equal(json.invoice.paidAt, null);
    assert.equal(json.invoice.paidByUserId, null);
    assert.equal(await prisma.expense.count({ where: { invoiceId: settled.id } }), 0);
    const afterOneOff = await prisma.invoiceBill.count({ where: { walletId: wallet.id, title: settled.title } });
    assert.equal(afterOneOff, 1, 'a one-off bill rolls nothing forward, so nothing is removed');
    // Idempotence: a second undo is a 409, never an error and never a second deletion.
    assert.equal((await call(`/api/invoices/${settled.id}/unpay`, owner.id)).status, 409);

    console.log('3. Monthly repeating bill: unpay also removes the rolled-forward occurrence...');
    const series = `series-unpay-${suffix}`;
    seriesIds.push(series);
    const rep = await makeInvoice({
      title: `Unpay Monthly ${suffix}`,
      isRecurring: true,
      recurrenceInterval: 'MONTHLY',
      seriesId: series,
    });
    assert.equal((await call(`/api/invoices/${rep.id}/pay`, owner.id)).status, 200);
    let rows = await prisma.invoiceBill.findMany({ where: { seriesId: series }, orderBy: { dueDate: 'asc' } });
    assert.equal(rows.length, 2, 'settling rolled the series forward');
    assert.equal(rows[1].dueDate.toISOString().slice(0, 10), '2031-04-10');
    rows.forEach((r) => invoiceIds.push(r.id));
    const logsBefore = await prisma.activityLog.count({ where: { walletId: wallet.id } });
    const resRep = await call(`/api/invoices/${rep.id}/unpay`, owner.id);
    assert.equal(resRep.status, 200);
    rows = await prisma.invoiceBill.findMany({ where: { seriesId: series } });
    assert.equal(rows.length, 1, 'the next occurrence is gone');
    assert.equal(rows[0].id, rep.id);
    assert.equal(rows[0].status, 'PENDING');
    assert.equal(await prisma.expense.count({ where: { invoiceId: rep.id } }), 0);
    assert.equal(await prisma.activityLog.count({ where: { walletId: wallet.id } }), logsBefore + 1, 'undo is logged');

    console.log('4. Settling again after an undo rolls forward again (round trip)...');
    assert.equal((await call(`/api/invoices/${rep.id}/pay`, owner.id)).status, 200);
    rows = await prisma.invoiceBill.findMany({ where: { seriesId: series } });
    assert.equal(rows.length, 2);
    rows.forEach((r) => invoiceIds.push(r.id));
    assert.equal(await prisma.expense.count({ where: { invoiceId: rep.id } }), 1);

    console.log('5. Next occurrence already settled: undo is refused and nothing changes...');
    const next = rows.find((r) => r.id !== rep.id)!;
    assert.equal((await call(`/api/invoices/${next.id}/pay`, owner.id)).status, 200);
    (await prisma.invoiceBill.findMany({ where: { seriesId: series } })).forEach((r) => invoiceIds.push(r.id));
    const refused = await call(`/api/invoices/${rep.id}/unpay`, owner.id);
    assert.equal(refused.status, 409);
    assert.equal(await prisma.expense.count({ where: { invoiceId: rep.id } }), 1);
    assert.equal((await prisma.invoiceBill.findUnique({ where: { id: rep.id } }))?.status, 'PAID');

    console.log('6. A subscription row stored without an interval rolls forward monthly and undoes the same way...');
    const subSeries = `series-unpay-sub-${suffix}`;
    seriesIds.push(subSeries);
    const sub = await makeInvoice({
      title: `Unpay Sub ${suffix}`,
      type: 'SUBSCRIPTION',
      isRecurring: true,
      recurrenceInterval: 'NONE',
      seriesId: subSeries,
    });
    assert.equal((await call(`/api/invoices/${sub.id}/pay`, owner.id)).status, 200);
    (await prisma.invoiceBill.findMany({ where: { seriesId: subSeries } })).forEach((r) => invoiceIds.push(r.id));
    assert.equal(await prisma.invoiceBill.count({ where: { seriesId: subSeries } }), 2);
    assert.equal((await call(`/api/invoices/${sub.id}/unpay`, owner.id)).status, 200);
    assert.equal(await prisma.invoiceBill.count({ where: { seriesId: subSeries } }), 1);
    assert.equal(await prisma.expense.count({ where: { invoiceId: sub.id } }), 0);

    console.log('7. Planned expense: realize then unrealize...');
    const planned = await prisma.plannedExpense.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        categoryId: wallet.categories[0].id,
        title: `Unrealize ${suffix}`,
        amount: 41,
        expectedDate: new Date('2031-05-05T00:00:00Z'),
      },
    });
    plannedIds.push(planned.id);
    assert.equal((await call(`/api/planned-expenses/${planned.id}/unrealize`, owner.id)).status, 409, 'pending -> 409');
    const realized = await call(`/api/planned-expenses/${planned.id}/realize`, owner.id, {});
    assert.equal(realized.status, 200);
    const expenseId = (await realized.json()).expense.id as string;
    assert.equal((await call(`/api/planned-expenses/${planned.id}/unrealize`, viewer.id)).status, 403);
    const undone = await call(`/api/planned-expenses/${planned.id}/unrealize`, owner.id);
    assert.equal(undone.status, 200);
    assert.equal((await undone.json()).plannedExpense.status, 'PENDING');
    assert.equal(await prisma.expense.findUnique({ where: { id: expenseId } }), null);
    const reread = await prisma.plannedExpense.findUnique({ where: { id: planned.id } });
    assert.equal(reread?.realizedExpenseId, null);

    console.log('8. Planned expense linked to a goal cannot be undone (the savings ledger is append-only)...');
    const bucket = await prisma.savingsBucket.create({
      data: { walletId: wallet.id, name: `Unrealize goal ${suffix}`, kind: 'GOAL', status: 'ACTIVE' },
    });
    bucketIds.push(bucket.id);
    const linked = await prisma.plannedExpense.create({
      data: {
        walletId: wallet.id,
        userId: owner.id,
        title: `Unrealize linked ${suffix}`,
        amount: 20,
        expectedDate: new Date('2031-06-05T00:00:00Z'),
        savingsBucketId: bucket.id,
      },
    });
    plannedIds.push(linked.id);
    const linkedReal = await call(`/api/planned-expenses/${linked.id}/realize`, owner.id, {});
    assert.equal(linkedReal.status, 200);
    assert.equal((await call(`/api/planned-expenses/${linked.id}/unrealize`, owner.id)).status, 409);
    assert.equal((await prisma.plannedExpense.findUnique({ where: { id: linked.id } }))?.status, 'REALIZED');

    console.log('9. A hand-entered next-month bill survives the undo (it is released, not deleted)...');
    const manualTitle = `Unpay Manual ${suffix}`;
    const manualNow = await makeInvoice({
      title: manualTitle,
      isRecurring: true,
      recurrenceInterval: 'MONTHLY',
      dueDate: new Date('2031-07-10T00:00:00Z'),
    });
    const manualNext = await makeInvoice({
      title: manualTitle,
      isRecurring: true,
      recurrenceInterval: 'MONTHLY',
      dueDate: new Date('2031-08-10T00:00:00Z'),
    });
    assert.ok(manualNext.seriesId !== manualNow.seriesId, 'the hand-entered row starts in its own series');
    seriesIds.push(manualNow.seriesId, manualNext.seriesId);
    assert.equal((await call(`/api/invoices/${manualNow.id}/pay`, owner.id)).status, 200);
    const adopted = await prisma.invoiceBill.findUnique({ where: { id: manualNext.id } });
    assert.equal(adopted?.seriesId, manualNow.seriesId, 'settling adopts the look-alike into the series');
    assert.equal(adopted?.adoptedFromId, manualNow.id, 'and records that it was adopted');
    assert.equal((await call(`/api/invoices/${manualNow.id}/unpay`, owner.id)).status, 200);
    const released = await prisma.invoiceBill.findUnique({ where: { id: manualNext.id } });
    assert.ok(released, 'undo must not delete a bill the household entered by hand');
    assert.notEqual(released.seriesId, manualNow.seriesId, 'it goes back to its own series');
    assert.equal(released.adoptedFromId, null, 'the adoption marker is cleared');
    assert.equal(released.status, 'PENDING');
    assert.equal(await prisma.expense.count({ where: { invoiceId: manualNext.id } }), 0);
    assert.equal((await prisma.invoiceBill.findUnique({ where: { id: manualNow.id } }))?.status, 'PENDING');

    console.log('10. A rolled-forward row moved to another date is still the one the undo removes...');
    const movedTitle = `Unpay Moved ${suffix}`;
    const moved = await makeInvoice({
      title: movedTitle,
      isRecurring: true,
      recurrenceInterval: 'MONTHLY',
      dueDate: new Date('2031-09-10T00:00:00Z'),
    });
    assert.equal((await call(`/api/invoices/${moved.id}/pay`, owner.id)).status, 200);
    const rolled = await prisma.invoiceBill.findFirst({ where: { rolledFromId: moved.id } });
    assert.ok(rolled, 'settling records the row it created');
    await prisma.invoiceBill.update({ where: { id: rolled.id }, data: { dueDate: new Date('2031-11-15T00:00:00Z') } });
    assert.equal((await call(`/api/invoices/${moved.id}/unpay`, owner.id)).status, 200);
    assert.equal(await prisma.invoiceBill.count({ where: { seriesId: moved.seriesId } }), 1, 'no second open occurrence is left behind');
    assert.equal(await prisma.invoiceBill.findUnique({ where: { id: rolled.id } }), null);

    console.log('✅ Unpay API tests passed.');
  } finally {
    await prisma.savingsTransaction.deleteMany({ where: { bucketId: { in: bucketIds } } });
    const linkedPlanned = await prisma.plannedExpense.findMany({ where: { id: { in: plannedIds } } });
    await prisma.plannedExpense.deleteMany({ where: { id: { in: plannedIds } } });
    await prisma.expense.deleteMany({
      where: { OR: [{ invoiceId: { in: invoiceIds } }, { id: { in: linkedPlanned.map((p) => p.realizedExpenseId).filter((x): x is string => Boolean(x)) } }] },
    });
    await prisma.savingsBucket.deleteMany({ where: { id: { in: bucketIds } } });
    await prisma.invoiceBill.deleteMany({ where: { OR: [{ id: { in: invoiceIds } }, { seriesId: { in: seriesIds } }] } });
    await prisma.walletMember.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.activityLog.deleteMany({ where: { userId: { in: createdUserIds } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
