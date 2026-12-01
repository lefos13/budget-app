import assert from 'node:assert/strict';
import { prisma } from '../src/lib/prisma';
import { normalizeDomainDates, runNormalizeDomainDates } from '../deploy/normalize-domain-dates.mjs';
import { toCalendarDate } from '../src/lib/calendar-date';

/*
 * The one-off normalisation step that rewrites legacy local-midnight domain dates to UTC midnight of
 * their Europe/Athens calendar date. It runs per table, logs counts, and a second run changes nothing.
 */
async function run() {
  const tz = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'default';
  console.log(`🧪 Starting domain-date normalisation test suite (TZ: ${tz})...\n`);

  let userId: string | null = null;
  let walletId: string | null = null;

  try {
    // Pure transform: legacy Athens midnight (2026-11-30T22:00Z) means Dec 1.
    assert.equal(toCalendarDate('2026-11-30T22:00:00.000Z').toISOString(), '2026-12-01T00:00:00.000Z');
    assert.equal(toCalendarDate('2026-06-30T21:00:00.000Z').toISOString(), '2026-07-01T00:00:00.000Z');
    assert.equal(toCalendarDate('2026-12-01T00:00:00.000Z').toISOString(), '2026-12-01T00:00:00.000Z');
    console.log('✓ Test 1: the transform is calendar-date based and leaves UTC-midnight values alone');

    const stamp = Date.now();
    const user = await prisma.user.create({
      data: { name: 'Normalise Test', email: `normalise-${stamp}@example.com` },
    });
    userId = user.id;

    const wallet = await prisma.wallet.create({
      data: {
        name: `Normalise ${stamp}`,
        monthlyBudget: 1000,
        members: { create: [{ userId: user.id, role: 'OWNER' }] },
      },
    });
    walletId = wallet.id;

    const legacy = new Date('2026-11-30T22:00:00.000Z'); // Athens midnight of Dec 1
    const alreadyNormalised = new Date('2026-12-15T00:00:00.000Z');

    const invoice = await prisma.invoiceBill.create({
      data: {
        walletId: wallet.id,
        userId: user.id,
        title: 'Legacy bill',
        amount: 10,
        dueDate: legacy,
        status: 'PAID',
        paidAt: legacy,
      },
    });
    const normalInvoice = await prisma.invoiceBill.create({
      data: {
        walletId: wallet.id,
        userId: user.id,
        title: 'Normal bill',
        amount: 5,
        dueDate: alreadyNormalised,
        status: 'PENDING',
      },
    });
    const planned = await prisma.plannedExpense.create({
      data: {
        walletId: wallet.id,
        userId: user.id,
        title: 'Legacy planned',
        amount: 20,
        expectedDate: legacy,
      },
    });
    const expense = await prisma.expense.create({
      data: {
        walletId: wallet.id,
        userId: user.id,
        title: 'Legacy expense',
        amount: 30,
        date: legacy,
      },
    });

    const lines: string[] = [];
    const first = await normalizeDomainDates(prisma, { walletId: wallet.id, log: (line) => lines.push(line) });

    assert.equal(first.totalUpdated, 4, 'dueDate, paidAt, expectedDate and expense date are rewritten');
    assert.deepEqual(
      first.tables.map((t) => `${t.table}.${t.field}:${t.updated}`),
      ['invoiceBill.dueDate:1', 'invoiceBill.paidAt:1', 'plannedExpense.expectedDate:1', 'expense.date:1']
    );
    assert.equal(lines.length, first.tables.length, 'each table logs one line');

    const expected = '2026-12-01T00:00:00.000Z';
    assert.equal((await prisma.invoiceBill.findUnique({ where: { id: invoice.id } }))?.dueDate.toISOString(), expected);
    assert.equal((await prisma.invoiceBill.findUnique({ where: { id: invoice.id } }))?.paidAt?.toISOString(), expected);
    assert.equal(
      (await prisma.plannedExpense.findUnique({ where: { id: planned.id } }))?.expectedDate.toISOString(),
      expected
    );
    assert.equal((await prisma.expense.findUnique({ where: { id: expense.id } }))?.date.toISOString(), expected);
    assert.equal(
      (await prisma.invoiceBill.findUnique({ where: { id: normalInvoice.id } }))?.dueDate.toISOString(),
      alreadyNormalised.toISOString(),
      'an already-normalised row is untouched'
    );
    console.log('✓ Test 2: legacy due/paid/expected/expense dates move to UTC midnight of their Athens day');

    const linesSecondRun: string[] = [];
    const second = await normalizeDomainDates(prisma, { walletId: wallet.id, log: (line) => linesSecondRun.push(line) });
    assert.equal(second.totalUpdated, 0, 'a second run changes nothing');
    assert.ok(linesSecondRun.every((line) => line.includes('0 updated')));
    console.log('✓ Test 3: the step is idempotent');

    // 4. The release entry runs the whole step in one transaction: a failure halfway leaves every row
    // as it was, because the old release is still live and must keep seeing the original data.
    const legacyA = await prisma.invoiceBill.create({
      data: { walletId: wallet.id, userId: user.id, title: 'Atomic A', amount: 1, dueDate: legacy, status: 'PENDING' },
    });
    const legacyB = await prisma.invoiceBill.create({
      data: { walletId: wallet.id, userId: user.id, title: 'Atomic B', amount: 1, dueDate: legacy, status: 'PENDING' },
    });
    let writes = 0;
    const failingClient = {
      $transaction: (callback: (tx: unknown) => Promise<unknown>, options?: unknown) =>
        prisma.$transaction((tx) => {
          const failing = new Proxy(tx, {
            get(target, prop, receiver) {
              const value = Reflect.get(target, prop, receiver);
              if (prop === 'invoiceBill' && value && typeof value === 'object') {
                return new Proxy(value, {
                  get(model, method, modelReceiver) {
                    const fn = Reflect.get(model, method, modelReceiver);
                    if (method !== 'update') return typeof fn === 'function' ? fn.bind(model) : fn;
                    return (...args: unknown[]) => {
                      writes += 1;
                      if (writes === 2) throw new Error('simulated failure');
                      return fn.apply(model, args);
                    };
                  },
                });
              }
              return typeof value === 'function' ? value.bind(target) : value;
            },
          });
          return callback(failing);
        }, options as never),
    };
    await assert.rejects(
      runNormalizeDomainDates(failingClient as never, { walletId: wallet.id, log: () => {} }),
      /simulated failure/
    );
    assert.equal(writes, 2, 'the first write happened before the failure');
    assert.equal(
      (await prisma.invoiceBill.findUnique({ where: { id: legacyA.id } }))?.dueDate.toISOString(),
      legacy.toISOString(),
      'the first write is rolled back'
    );
    assert.equal(
      (await prisma.invoiceBill.findUnique({ where: { id: legacyB.id } }))?.dueDate.toISOString(),
      legacy.toISOString(),
      'the failing row is untouched'
    );
    console.log('✓ Test 4: a mid-run failure rolls the whole normalisation back');

    console.log('\n🎉 ALL DOMAIN-DATE NORMALISATION TESTS PASSED SUCCESSFULLY!\n');
  } catch (err) {
    console.error('❌ Test failed:', err);
    process.exitCode = 1;
  } finally {
    if (walletId) await prisma.wallet.delete({ where: { id: walletId } }).catch(() => {}); 
    if (userId) await prisma.user.delete({ where: { id: userId } }).catch(() => {});
    await prisma.$disconnect();
  }
}

run();
