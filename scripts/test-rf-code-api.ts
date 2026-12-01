import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import { addDaysToCalendarDateKey, userTodayCalendarDateKey } from '../src/lib/calendar-date';

/*
 * RF codes over HTTP: create/edit validation, storage shape, the upcoming-payments read model,
 * and the recurrence roll-forward that carries the reference to the next occurrence.
 * Runs against the dev server: BASE_URL defaults to http://localhost:3000.
 */

const VALID_RF = 'RF09539007547034123456789';
const VALID_RF_LETTERS = 'RF71ABC123456789012345678';
const INVALID_RF = 'RF09539007547034123456788';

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
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;

  const createdInvoiceIds: string[] = [];
  const createdPlannedIds: string[] = [];
  const createdSeriesIds: string[] = [];

  const headers = { 'Content-Type': 'application/json', 'x-user-id': owner.id };
  const post = (path: string, body: Record<string, unknown>) =>
    fetch(`${BASE_URL}${path}`, { method: 'POST', headers, body: JSON.stringify(body), cache: 'no-store' });
  const patch = (path: string, body: Record<string, unknown>) =>
    fetch(`${BASE_URL}${path}`, { method: 'PATCH', headers, body: JSON.stringify(body), cache: 'no-store' });

  try {
    // --- 1. A repeating bill is created with a normalized RF code ---
    const createRes = await post('/api/invoices', {
      walletId: wallet.id,
      title: `ΔΕΗ RF ${suffix}`,
      amount: 64.2,
      type: 'BILL',
      dueDate: today,
      isRecurring: true,
      recurrenceInterval: 'MONTHLY',
      invoiceNumber: 'INV-2026-001',
      rfCode: 'rf09 5390 0754 7034 1234 56789',
    });
    assert.equal(createRes.status, 201, `invoice POST returned ${createRes.status}`);
    const created = await createRes.json();
    const invoiceId = created.invoice.id as string;
    createdInvoiceIds.push(invoiceId);
    createdSeriesIds.push(created.invoice.seriesId as string);
    assert.equal(created.invoice.rfCode, VALID_RF, 'a grouped, lowercase code is stored normalized');
    assert.equal(created.invoice.invoiceNumber, 'INV-2026-001', 'invoiceNumber stays a general document number');

    const listed = await prisma.invoiceBill.findUnique({ where: { id: invoiceId } });
    assert.equal(listed?.rfCode, VALID_RF);

    const getRes = await fetch(`${BASE_URL}/api/invoices?walletId=${wallet.id}&today=${today}`, {
      headers: { 'x-user-id': owner.id },
      cache: 'no-store',
    });
    assert.equal(getRes.status, 200);
    const getBody = await getRes.json();
    const readBack = getBody.invoices.find((row: { id: string }) => row.id === invoiceId);
    assert.equal(readBack.rfCode, VALID_RF, 'the list returns the RF code');
    console.log('✓ Test 1: a bill is created with a normalized RF code next to invoiceNumber');
    process.stdout.write('');

    // --- 2. An invalid check digit or length is refused, no row created ---
    for (const bad of [INVALID_RF, 'RF0953900754703412345678', 'DE09539007547034123456789', 'not-a-code']) {
      const res = await post('/api/invoices', {
        walletId: wallet.id,
        title: `Bad RF ${suffix}`,
        amount: 10,
        dueDate: today,
        rfCode: bad,
      });
      assert.equal(res.status, 400, `"${bad}" must be refused`);
      const json = await res.json();
      assert.match(json.error, /RF code/i);
    }
    assert.equal(
      await prisma.invoiceBill.count({ where: { walletId: wallet.id, title: `Bad RF ${suffix}` } }),
      0,
      'a refused code creates no bill'
    );
    console.log('✓ Test 2: wrong checksum, wrong length and wrong prefix are 400 and store nothing');

    // --- 3. Editing replaces or clears the code ---
    const editRes = await patch(`/api/invoices/${invoiceId}`, { rfCode: 'RF71 ABC1 2345 6789 0123 45678' });
    assert.equal(editRes.status, 200, `PATCH returned ${editRes.status}`);
    assert.equal((await editRes.json()).invoice.rfCode, VALID_RF_LETTERS, 'letters are allowed');

    const invalidEdit = await patch(`/api/invoices/${invoiceId}`, { rfCode: INVALID_RF });
    assert.equal(invalidEdit.status, 400, 'an invalid edit is refused');
    assert.equal(
      (await prisma.invoiceBill.findUnique({ where: { id: invoiceId } }))?.rfCode,
      VALID_RF_LETTERS,
      'the refused edit leaves the stored code alone'
    );

    const clearRes = await patch(`/api/invoices/${invoiceId}`, { rfCode: '' });
    assert.equal(clearRes.status, 200);
    assert.equal((await clearRes.json()).invoice.rfCode, null, 'an empty value clears the code');

    const restoreRes = await patch(`/api/invoices/${invoiceId}`, { rfCode: VALID_RF });
    assert.equal(restoreRes.status, 200);
    console.log('✓ Test 3: editing validates, replaces and clears the RF code');

    // --- 4. One-off planned payments carry an RF code too ---
    const plannedRes = await post('/api/planned-expenses', {
      walletId: wallet.id,
      title: `Νερό RF ${suffix}`,
      amount: 28.5,
      expectedDate: addDaysToCalendarDateKey(today, 9),
      rfCode: 'RF40 1234 5678 9012 3456 78901',
    });
    assert.equal(plannedRes.status, 201, `planned POST returned ${plannedRes.status}`);
    const planned = (await plannedRes.json()).plannedExpense;
    const plannedId = planned.id as string;
    createdPlannedIds.push(plannedId);
    assert.equal(planned.rfCode, 'RF40123456789012345678901');

    const invalidPlanned = await patch(`/api/planned-expenses/${plannedId}`, { rfCode: INVALID_RF });
    assert.equal(invalidPlanned.status, 400, 'a planned payment validates its code too');

    const plannedEdit = await patch(`/api/planned-expenses/${plannedId}`, { rfCode: VALID_RF });
    assert.equal(plannedEdit.status, 200);
    assert.equal((await plannedEdit.json()).plannedExpense.rfCode, VALID_RF);
    console.log('✓ Test 4: one-off upcoming payments accept, validate and edit an RF code');

    // --- 5. The upcoming-payments read model exposes the code on both kinds ---
    const paymentsRes = await fetch(
      `${BASE_URL}/api/payments?walletId=${wallet.id}&today=${today}&view=month`,
      { headers: { 'x-user-id': owner.id }, cache: 'no-store' }
    );
    assert.equal(paymentsRes.status, 200);
    const payments = await paymentsRes.json();
    const billItem = payments.items.find((item: { id: string }) => item.id === invoiceId);
    const plannedItem = payments.items.find((item: { id: string }) => item.id === plannedId);
    assert.ok(billItem, 'the bill is in the month view');
    assert.ok(plannedItem, 'the planned payment is in the month view');
    assert.equal(billItem.rfCode, VALID_RF, 'a bill item exposes its RF code');
    assert.equal(plannedItem.rfCode, VALID_RF, 'a planned item exposes its RF code');
    console.log('✓ Test 5: /api/payments exposes rfCode for bills and planned payments');

    // --- 6. Mark paid rolls the code forward to the next occurrence ---
    const payRes = await post(`/api/invoices/${invoiceId}/pay`, { paidDate: today });
    assert.equal(payRes.status, 200, `pay returned ${payRes.status}`);
    const paid = (await payRes.json()).invoice;
    assert.equal(paid.status, 'PAID');

    const occurrences = await prisma.invoiceBill.findMany({
      where: { walletId: wallet.id, seriesId: createdSeriesIds[0] },
      orderBy: { dueDate: 'asc' },
    });
    const next = occurrences.find((row) => row.rolledFromId === invoiceId);
    assert.ok(next, 'settling a repeating bill created the next occurrence');
    assert.equal(next!.rfCode, VALID_RF, 'the RF code carries forward to the next occurrence');
    assert.equal(next!.invoiceNumber, null, 'the document number does not roll forward');
    assert.equal(next!.status !== 'PAID', true);
    createdInvoiceIds.push(next!.id);
    console.log('✓ Test 6: Mark paid copies the RF code onto the rolled-over occurrence');
    process.stdout.write('');

    console.log('\n🎉 ALL RF CODE API TESTS PASSED SUCCESSFULLY!\n');
  } catch (err) {
    console.error('❌ Test failed:', err);
    process.exitCode = 1;
  } finally {
    // Only this test's rows: linked expenses first, then bills and planned payments.
    if (createdSeriesIds.length) {
      const seriesInvoices = await prisma.invoiceBill.findMany({
        where: { walletId: wallet.id, seriesId: { in: createdSeriesIds } },
        select: { id: true },
      });
      const ids = seriesInvoices.map((row) => row.id);
      if (ids.length) {
        await prisma.expense.deleteMany({ where: { invoiceId: { in: ids } } });
        await prisma.invoiceBill.deleteMany({ where: { id: { in: ids } } });
      }
    } else if (createdInvoiceIds.length) {
      await prisma.expense.deleteMany({ where: { invoiceId: { in: createdInvoiceIds } } });
      await prisma.invoiceBill.deleteMany({ where: { id: { in: createdInvoiceIds } } });
    }
    if (createdPlannedIds.length) {
      await prisma.plannedExpense.deleteMany({ where: { id: { in: createdPlannedIds } } });
    }
    await prisma.activityLog.deleteMany({
      where: { walletId: wallet.id, details: { contains: suffix } },
    });
  }
}

main();
