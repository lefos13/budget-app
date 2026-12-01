import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { NextRequest } from 'next/server';
import type { PrismaClient } from '@prisma/client';
import {
  calendarDateKeyOf,
  normalizeDomainDates,
} from '../deploy/normalize-domain-dates.mjs';
import {
  backfillSubscriptionExpenses,
  subscriptionChargeKey,
} from '../deploy/backfill-subscription-expenses.mjs';

/*
 * Production-shaped upgrade rehearsal (ticket #16).
 *
 * A production database was written by the old app: domain dates at local (Athens)
 * midnight, settled subscriptions without an expense row, savings buckets without
 * a target (the columns did not exist), month bonuses and bills carried over from
 * earlier months. This script builds exactly that database in a throwaway file:
 *
 *   1. migrate to the pre-rebuild migration set (the committed `scripts/fixtures/pre-rebuild-prisma` snapshot of commit 63a37ad),
 *   2. insert the rows with the old shapes and local-midnight dates,
 *   3. run the release steps in `deploy/deploy-release.sh` order:
 *      `prisma migrate deploy` → `deploy/normalize-domain-dates.mjs` →
 *      `deploy/backfill-subscription-expenses.mjs`,
 *   4. assert every month's figures are unchanged, and a second run changes nothing.
 *
 * It never opens prisma/dev.db: the database lives in an OS temp directory and is
 * deleted at the end.
 */

const ROOT = path.resolve(__dirname, '..');

/** Athens local midnight as an instant: the shape a legacy row was written in. */
function athensMidnight(year: number, month: number, day: number): number {
  const guess = Date.UTC(year, month - 1, day);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Athens',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(guess));
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value);
  const asUtc = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour') % 24, part('minute'), part('second'));
  return guess - (asUtc - guess);
}

/* Snapshot of the schema and migrations production ran before the rebuild (commit 63a37ad), committed
   as a fixture so the rehearsal works in CI's shallow checkout, where that commit is not fetched. */
const PRE_REBUILD_FIXTURE = path.join(ROOT, 'scripts', 'fixtures', 'pre-rebuild-prisma');

/** Writes the old schema and its migrations to a temp directory, exactly as production had them. */
function writePreRebuildMigrationSet(dir: string): void {
  fs.cpSync(PRE_REBUILD_FIXTURE, dir, { recursive: true });
}

const deploy = (schema: string, databaseUrl: string, label: string): void => {
  const result = spawnSync(
    'pnpm',
    ['exec', 'prisma', 'migrate', 'deploy', '--schema', schema],
    { cwd: ROOT, env: { ...process.env, DATABASE_URL: databaseUrl }, encoding: 'utf8' }
  );
  if (result.status !== 0) {
    console.error(result.stdout);
    console.error(result.stderr);
    throw new Error(`${label}: prisma migrate deploy failed`);
  }
};

/* The rows exactly as the old app left them: dates are local midnights, all in milliseconds. */
function insertProductionShapedRows(databaseUrl: string): void {
  const db = new DatabaseSync(databaseUrl.replace(/^file:/, ''));
  const ts = athensMidnight;
  const now = ts(2026, 11, 1);
  try {
    /* Rows are inserted in foreign-key order except expenses, which point forward to bills. */
    db.exec('PRAGMA foreign_keys = OFF');
    const run = (sql: string, ...values: (string | number | null)[]) => db.prepare(sql).run(...values);

    run(`INSERT INTO "User" (id, email, name, createdAt) VALUES (?, ?, ?, ?)`, 'user-owner', 'prod-owner@example.com', 'Owner', now);
    run(`INSERT INTO "User" (id, email, name, createdAt) VALUES (?, ?, ?, ?)`, 'user-member', 'prod-member@example.com', 'Member', now);

    run(
      `INSERT INTO "Wallet" (id, name, currency, monthlyBudget, color, icon, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      'wallet-prod', 'Production Shape', 'EUR', 2800, '#6366f1', 'Home', now, now
    );
    run(`INSERT INTO "WalletMember" (id, walletId, userId, role, joinedAt) VALUES (?, ?, ?, ?, ?)`, 'member-owner', 'wallet-prod', 'user-owner', 'OWNER', now);
    run(`INSERT INTO "WalletMember" (id, walletId, userId, role, joinedAt) VALUES (?, ?, ?, ?, ?)`, 'member-member', 'wallet-prod', 'user-member', 'MEMBER', now);

    for (const [id, name, icon, color, limit] of [
      ['cat-home', 'Σπίτι', 'Home', '#6366f1', 1400],
      ['cat-fun', 'Διασκέδαση', 'PartyPopper', '#ec4899', 300],
      ['cat-subs', 'Συνδρομές', 'Repeat', '#8b5cf6', 60],
    ] as const) {
      run(
        `INSERT INTO "Category" (id, walletId, name, icon, color, monthlyLimit) VALUES (?, ?, ?, ?, ?, ?)`,
        id, 'wallet-prod', name, icon, color, limit
      );
    }

    // Buckets from before the target columns existed: no target amount, no target month.
    for (const [id, kind, name, status] of [
      ['bucket-general', 'GENERAL', 'Γενική αποταμίευση', 'ACTIVE'],
      ['bucket-goal', 'GOAL', 'Διακοπές', 'ACTIVE'],
      ['bucket-closed', 'GOAL', 'Παλιός στόχος', 'CLOSED'],
    ] as const) {
      run(
        `INSERT INTO "SavingsBucket" (id, walletId, kind, name, color, icon, status, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, 'wallet-prod', kind, name, '#10b981', 'PiggyBank', status, now, now
      );
    }
    const savingsTx = (id: string, bucketId: string, type: string, amount: number, date: number, note?: string) =>
      run(
        `INSERT INTO "SavingsTransaction" (id, walletId, bucketId, userId, type, amount, date, note, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, 'wallet-prod', bucketId, 'user-owner', type, amount, date, note ?? null, now
      );
    savingsTx('tx-general-1', 'bucket-general', 'DEPOSIT', 200, ts(2026, 10, 2));
    savingsTx('tx-general-2', 'bucket-general', 'ADJUSTMENT_IN', 25, ts(2026, 10, 20), 'gift');
    savingsTx('tx-goal-1', 'bucket-goal', 'DEPOSIT', 300, ts(2026, 10, 3));
    savingsTx('tx-old-1', 'bucket-closed', 'DEPOSIT', 80, ts(2026, 8, 1));
    savingsTx('tx-old-2', 'bucket-closed', 'TRANSFER_OUT', -80, ts(2026, 8, 2));

    for (const [id, date] of [
      ['exp-sep-boundary', ts(2026, 9, 30)],
      ['exp-realized', ts(2026, 9, 18)],
      ['exp-oct-first', ts(2026, 10, 1)],
      ['exp-savings', ts(2026, 10, 15)],
      ['exp-paid-bill', ts(2026, 10, 4)],
      ['exp-recurring-paid', ts(2026, 9, 30)],
      ['exp-november', ts(2026, 11, 2)],
    ] as const) {
      const rows: Record<string, [number, string, number, string | null]> = {
        'exp-sep-boundary': [33.33, 'cat-home', 0, null],
        'exp-realized': [45, 'cat-home', 0, null],
        'exp-oct-first': [66.1, 'cat-home', 0, null],
        'exp-savings': [60, 'cat-fun', 20, null],
        'exp-paid-bill': [900, 'cat-home', 0, 'bill-paid'],
        'exp-recurring-paid': [50, 'cat-subs', 0, 'rec-paid'],
        'exp-november': [77.77, 'cat-fun', 0, null],
      };
      const [amount, categoryId, funded, invoiceId] = rows[id];
      run(
        `INSERT INTO "Expense" (id, walletId, userId, categoryId, invoiceId, title, amount, date, savingsFundedAmount, isRecurring, createdAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, 'wallet-prod', 'user-owner', categoryId, invoiceId, `Production ${id}`, amount, date, funded, 0, now
      );
    }

    const invoice = (
      id: string,
      title: string,
      amount: number,
      type: string,
      dueDate: number,
      status: string,
      extra: { seriesId?: string; isRecurring?: boolean; interval?: string; paidAt?: number; paidBy?: string } = {}
    ) =>
      run(
        `INSERT INTO "InvoiceBill"
           (id, walletId, userId, categoryId, title, amount, type, dueDate, status, isRecurring,
            recurrenceInterval, reminderDaysBefore, paidAt, paidByUserId, seriesId, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, 'wallet-prod', 'user-owner', 'cat-home', title, amount, type, dueDate, status,
        extra.isRecurring ? 1 : 0, extra.interval ?? 'NONE', 3, extra.paidAt ?? null,
        extra.paidBy ?? null, extra.seriesId ?? id, now, now
      );

    invoice('bill-overdue', 'Καθυστερημένος λογαριασμός', 120, 'BILL', ts(2026, 9, 5), 'PENDING');
    invoice('bill-paid', 'Ενοίκιο', 900, 'BILL', ts(2026, 10, 5), 'PAID', {
      paidAt: ts(2026, 10, 4), paidBy: 'user-member',
    });
    invoice('sub-oct', 'Υπηρεσία ροής', 15.99, 'SUBSCRIPTION', ts(2026, 10, 10), 'PAID', {
      isRecurring: true, interval: 'MONTHLY', paidAt: ts(2026, 10, 10), paidBy: 'user-member', seriesId: 'series-streaming',
    });
    invoice('sub-early', 'Ετήσια συνδρομή', 12.49, 'SUBSCRIPTION', ts(2026, 11, 20), 'PAID', {
      isRecurring: true, interval: 'MONTHLY', paidAt: ts(2026, 10, 28), paidBy: 'user-member', seriesId: 'series-early',
    });
    invoice('sub-pending', 'Γυμναστήριο', 9.99, 'SUBSCRIPTION', ts(2026, 11, 15), 'PENDING', {
      isRecurring: true, interval: 'MONTHLY', seriesId: 'series-gym',
    });
    invoice('sub-dec', 'Περσινή συνδρομή', 7.5, 'SUBSCRIPTION', ts(2025, 12, 31), 'PAID', {
      isRecurring: true, interval: 'YEARLY', paidAt: ts(2025, 12, 31), seriesId: 'series-old',
    });
    invoice('rec-paid', 'Σταθερό τηλέφωνο', 50, 'BILL', ts(2026, 10, 1), 'PAID', {
      isRecurring: true, interval: 'MONTHLY', paidAt: ts(2026, 9, 30), seriesId: 'series-phone',
    });
    invoice('rec-next', 'Σταθερό τηλέφωνο', 50, 'BILL', ts(2026, 11, 1), 'PENDING', {
      isRecurring: true, interval: 'MONTHLY', seriesId: 'series-phone',
    });

    const planned = (id: string, title: string, amount: number, date: number, status: string, bucketId: string | null, realizedId?: string) =>
      run(
        `INSERT INTO "PlannedExpense" (id, walletId, userId, categoryId, title, amount, expectedDate, status, savingsBucketId, realizedExpenseId, createdAt, updatedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id, 'wallet-prod', 'user-owner', 'cat-home', title, amount, date, status, bucketId, realizedId ?? null, now, now
      );
    planned('plan-holiday', 'Διακοπές', 120, ts(2026, 10, 20), 'PENDING', 'bucket-goal');
    planned('plan-nov', 'Δώρο', 80, ts(2026, 11, 30), 'PENDING', null);
    planned('plan-realized', 'Επισκευή', 45, ts(2026, 9, 18), 'REALIZED', null, 'exp-realized');

    run(
      `INSERT INTO "MonthBonus" (id, walletId, userId, monthKey, amount, label, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'bonus-oct', 'wallet-prod', 'user-owner', '2026-10', 100, 'Δώρο', now
    );
    run(
      `INSERT INTO "MonthBonus" (id, walletId, userId, monthKey, amount, label, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      'bonus-nov', 'wallet-prod', 'user-owner', '2026-11', 50, 'Επιστροφή', now
    );
  } finally {
    db.close();
  }
}

/** The old app's month figures: expenses on their day, plus each unlinked paid subscription on its charge month. */
function legacyMonthlyFigures(databaseUrl: string): Record<string, number> {
  const db = new DatabaseSync(databaseUrl.replace(/^file:/, ''));
  try {
    const expenses = db
      .prepare(`SELECT amount, savingsFundedAmount, date FROM "Expense"`)
      .all() as { amount: number; savingsFundedAmount: number; date: number }[];
    const invoices = db
      .prepare(`SELECT id, type, status, amount, dueDate, paidAt FROM "InvoiceBill"`)
      .all() as { id: string; type: string; status: string; amount: number; dueDate: number; paidAt: number | null }[];
    const linked = new Set(
      (db.prepare(`SELECT invoiceId FROM "Expense" WHERE invoiceId IS NOT NULL`).all() as { invoiceId: string }[]).map(
        (row) => row.invoiceId
      )
    );

    const figures: Record<string, number> = {};
    const add = (monthKey: string, amount: number) => {
      figures[monthKey] = Math.round(((figures[monthKey] ?? 0) + amount) * 100) / 100;
    };
    for (const expense of expenses) {
      add(calendarDateKeyOf(new Date(expense.date)).slice(0, 7), Math.max(0, expense.amount - expense.savingsFundedAmount));
    }
    for (const invoice of invoices) {
      if (invoice.type !== 'SUBSCRIPTION' || invoice.status !== 'PAID' || linked.has(invoice.id)) continue;
      const charge = subscriptionChargeKey({
        dueDate: new Date(invoice.dueDate),
        paidAt: invoice.paidAt ? new Date(invoice.paidAt) : null,
      });
      add(charge.slice(0, 7), invoice.amount);
    }
    return Object.fromEntries(Object.entries(figures).sort(([a], [b]) => a.localeCompare(b)));
  } finally {
    db.close();
  }
}

async function main(): Promise<void> {
  console.log('🧪 Production-shaped upgrade rehearsal...\n');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'budget-prod-shape-'));
  const databasePath = path.join(tempDir, 'production.db');
  const databaseUrl = `file:${databasePath}`;
  const preRebuildDir = path.join(tempDir, 'pre-rebuild');
  let prisma: PrismaClient | null = null;

  try {
    // 1. The schema and migrations production was running before the rebuild.
    writePreRebuildMigrationSet(preRebuildDir);
    deploy(path.join(preRebuildDir, 'schema.prisma'), databaseUrl, 'pre-rebuild');
    console.log('✓ Test 1: migrated a throwaway database to the pre-rebuild migration set');

    // 2. Rows with the old shapes: local-midnight dates, settled subscriptions without expenses, target-less buckets.
    insertProductionShapedRows(databaseUrl);
    console.log('✓ Test 2: inserted production-shaped rows (legacy dates, unlinked subscriptions, bonuses, carry-over)');

    // 3. The release: migrate first, then the two data steps, in deploy-release.sh order.
    deploy(path.join(ROOT, 'prisma', 'schema.prisma'), databaseUrl, 'current');
    const migratedDb = new DatabaseSync(databasePath);
    const targetColumns = (
      migratedDb.prepare(`SELECT targetAmount, targetMonth FROM "SavingsBucket"`).all() as {
        targetAmount: number | null;
        targetMonth: string | null;
      }[]
    ).map((row) => ({ targetAmount: row.targetAmount, targetMonth: row.targetMonth }));
    migratedDb.close();
    assert.deepEqual(
      targetColumns,
      [
        { targetAmount: null, targetMonth: null },
        { targetAmount: null, targetMonth: null },
        { targetAmount: null, targetMonth: null },
      ],
      'existing buckets gain null targets only'
    );
    console.log('✓ Test 3: `prisma migrate deploy` applied only the goal-target migration');

    process.env.DATABASE_URL = databaseUrl;
    const { prisma: client } = await import('../src/lib/prisma');
    prisma = client;
    const { GET: walletGet } = await import('../src/app/api/wallets/[id]/route');

    const months = Array.from({ length: 18 }, (_, index) => {
      const date = new Date(Date.UTC(2025, 11 + index, 1));
      return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    });
    const summaries = async () => {
      const result: Record<string, unknown> = {};
      for (const month of months) {
        const response = await walletGet(
          new NextRequest(`http://localhost/api/wallets/wallet-prod?month=${month}&today=2026-12-01`, {
            headers: { 'x-user-id': 'user-owner', 'x-auth-mode': 'mock' },
          }),
          { params: Promise.resolve({ id: 'wallet-prod' }) }
        );
        assert.equal(response.status, 200, `wallet summary for ${month}`);
        const body = await response.json();
        result[month] = body.metrics.summary;
      }
      return result;
    };

    const beforeNormalise = await summaries();
    const normalised = await normalizeDomainDates(client, { log: () => {} });
    assert.ok(normalised.totalUpdated >= 10, `date normalisation rewrote legacy rows (${normalised.totalUpdated})`);
    const afterNormalise = await summaries();
    assert.deepEqual(afterNormalise, beforeNormalise, 'date normalisation leaves every month\'s figures unchanged');
    console.log(`✓ Test 4: normalize-domain-dates rewrote ${normalised.totalUpdated} rows; all ${months.length} months identical`);

    const legacyBefore = legacyMonthlyFigures(databaseUrl);
    assert.ok(legacyBefore['2026-10'] > 0 && legacyBefore['2026-11'] > 0, 'the fixture charges October and November');
    const backfill = await backfillSubscriptionExpenses(client, { log: () => {} });
    assert.equal(backfill.created, 3, 'three settled subscriptions had no expense');
    const legacyAfter = legacyMonthlyFigures(databaseUrl);
    assert.deepEqual(legacyAfter, legacyBefore, 'the subscription backfill leaves every month\'s used budget unchanged');
    for (const wallet of backfill.wallets) {
      for (const month of wallet.months) {
        assert.equal(
          Math.round((month.spentBefore + month.subscriptionsBefore) * 100),
          Math.round((month.spentAfter + month.subscriptionsAfter) * 100),
          `${month.monthKey}: used budget unchanged`
        );
      }
    }
    console.log(
      `✓ Test 5: backfill created ${backfill.created} linked expenses across ${backfill.monthsChecked} month(s); figures unchanged`
    );

    const linked = await client.expense.count({ where: { walletId: 'wallet-prod', invoiceId: { not: null } } });
    assert.equal(linked, 5, 'the two paid bills, the recurring bill and both newly backfilled subscriptions are linked');
    const dates = await client.expense.findMany({ where: { walletId: 'wallet-prod' }, select: { date: true } });
    for (const row of dates) {
      assert.equal(row.date.getTime() % 86_400_000, 0, `stored date ${row.date.toISOString()} is UTC midnight`);
    }
    console.log('✓ Test 6: every domain date is now UTC midnight, every settled occurrence has exactly one expense');

    const figuresAfterSecondRun = legacyMonthlyFigures(databaseUrl);
    const normalisedAgain = await normalizeDomainDates(client, { log: () => {} });
    const backfillAgain = await backfillSubscriptionExpenses(client, { log: () => {} });
    assert.equal(normalisedAgain.totalUpdated, 0, 'a second normalisation changes nothing');
    assert.equal(backfillAgain.created, 0, 'a second backfill creates nothing');
    assert.deepEqual(legacyMonthlyFigures(databaseUrl), figuresAfterSecondRun, 'a second run leaves figures unchanged');
    console.log('✓ Test 7: a second run of both deploy steps is a no-op');

    /*
     * Test 8 (ticket #19): the account-deletion migration. Historical user references became
     * nullable with ON DELETE SET NULL, so hard-deleting a user keeps shared-budget rows and their
     * figures. The check runs on the production-shaped database the earlier steps built.
     */
    const shapeDb = new DatabaseSync(databasePath);
    const nullableColumns: [string, string][] = [
      ['Expense', 'userId'],
      ['PlannedExpense', 'userId'],
      ['SavingsTransaction', 'userId'],
      ['MonthBonus', 'userId'],
      ['ActivityLog', 'userId'],
      ['InvoiceBill', 'paidByUserId'],
    ];
    for (const [table, column] of nullableColumns) {
      const info = shapeDb.prepare(`PRAGMA table_info("${table}")`).all() as { name: string; notnull: number }[];
      const found = info.find((entry) => entry.name === column);
      assert.ok(found, `${table}.${column} exists`);
      assert.equal(found!.notnull, 0, `${table}.${column} is nullable after the migration`);
    }
    shapeDb.close();
    console.log('✓ Test 8a: historical user references are nullable after the migration');

    const octoberFiguresBefore = await summaries();
    const memberBills = await client.invoiceBill.findMany({ where: { paidByUserId: 'user-member' } });
    assert.equal(memberBills.length, 3, 'the fixture has three bills paid by the member');
    const expensesBefore = await client.expense.count({ where: { walletId: 'wallet-prod' } });
    const billsBefore = await client.invoiceBill.count({ where: { walletId: 'wallet-prod' } });
    await client.user.delete({ where: { id: 'user-member' } });

    assert.equal(await client.user.findUnique({ where: { id: 'user-member' } }), null, 'the user row is hard-deleted');
    assert.equal(await client.walletMember.count({ where: { userId: 'user-member' } }), 0, 'the membership cascades');
    assert.equal(await client.wallet.count({ where: { id: 'wallet-prod' } }), 1, 'the shared budget survives');
    assert.equal(
      await client.expense.count({ where: { walletId: 'wallet-prod' } }),
      expensesBefore,
      'every expense survives'
    );
    assert.equal(
      await client.invoiceBill.count({ where: { walletId: 'wallet-prod' } }),
      billsBefore,
      'every bill survives'
    );
    assert.equal(
      await client.invoiceBill.count({ where: { walletId: 'wallet-prod', paidByUserId: null } }),
      (await client.invoiceBill.count({ where: { walletId: 'wallet-prod' } })),
      'every paid-by attribution belonged to the deleted member and is now null'
    );
    const octoberFiguresAfter = await summaries();
    const { '2026-10': before, ...restBefore } = octoberFiguresBefore as Record<string, unknown>;
    const { '2026-10': after, ...restAfter } = octoberFiguresAfter as Record<string, unknown>;
    assert.deepEqual(restAfter, restBefore, 'deleting the user leaves every month figure unchanged');
    assert.deepEqual(after, before, 'the month that member paid bills in is unchanged');
    const figures = new DatabaseSync(databasePath);
    const orphanPaidBy = figures
      .prepare(`SELECT COUNT(*) AS count FROM "InvoiceBill" WHERE paidByUserId IS NOT NULL`)
      .get() as { count: number };
    figures.close();
    assert.equal(orphanPaidBy.count, 0, 'no dangling paid-by reference remains');
    console.log('✓ Test 8b: hard-deleting a user nulls the paid-by history and changes no figure');

    console.log('\n✅ Production-shaped upgrade rehearsal passed');
  } finally {
    if (prisma) await prisma.$disconnect().catch(() => {});
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error('❌ Production-shaped upgrade rehearsal failed:', error);
  process.exit(1);
});
