import assert from 'node:assert/strict';
import {
  getDueDayDifference,
  isInvoiceOverdue,
  isInvoiceImminent,
  isInvoiceUrgent,
  isOverdueItem,
  getUrgentBills,
  getUnpaidForMonth,
  getMonthBills,
  getAlertSummary,
  getAlertCount,
  hasOverdueAlerts,
  getAlertBadgeInfo,
  BaseAlertInvoice,
} from '../src/lib/bill-alerts';
import { computeMonthProjection } from '../src/lib/month-projection';

/*
 * One overdue rule: due calendar date before today and not settled. Stored OVERDUE/PENDING is never
 * read for display. Every function takes an explicit "today" calendar date, so the suite is identical
 * under TZ=Europe/Athens and TZ=UTC.
 */
function run() {
  const currentTz = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'default';
  console.log(`🧪 Starting bill alerts unit test suite (TZ: ${currentTz})...\n`);

  try {
    const today = '2026-09-30';

    // --- 1. Today boundaries: all-day calendar dates, not instants ---
    assert.equal(getDueDayDifference('2026-09-25', today), -5);
    assert.equal(isInvoiceOverdue('2026-09-25', today), true);
    assert.equal(isInvoiceImminent('2026-09-25', today), false);
    assert.equal(isInvoiceUrgent('2026-09-25', today), true);

    assert.equal(getDueDayDifference('2026-09-29', today), -1);
    assert.equal(isInvoiceOverdue('2026-09-29', today), true);

    // Due today is never overdue, whatever time of day the value was stored at.
    assert.equal(getDueDayDifference('2026-09-30', today), 0);
    assert.equal(isInvoiceOverdue('2026-09-30', today), false);
    assert.equal(isInvoiceOverdue('2026-09-30T00:00:00.000Z', today), false);
    assert.equal(isInvoiceOverdue('2026-09-29T22:00:00.000Z', today), false); // legacy Athens midnight of Sep 30
    assert.equal(isInvoiceImminent('2026-09-30', today), true);
    assert.equal(isInvoiceUrgent('2026-09-30', today), true);

    assert.equal(getDueDayDifference('2026-10-01', today), 1);
    assert.equal(isInvoiceOverdue('2026-10-01', today), false);

    assert.equal(isInvoiceImminent('2026-10-03', today), true);
    assert.equal(isInvoiceUrgent('2026-10-03', today), true);
    assert.equal(isInvoiceImminent('2026-10-04', today), false);
    assert.equal(isInvoiceUrgent('2026-10-04', today), false);
    console.log('✓ Test 1: overdue/due-today/due-soon boundaries use the shared calendar date rule');

    // --- 2. Paid is settled and excluded everywhere ---
    const sampleInvoices: BaseAlertInvoice[] = [
      { id: 'inv-1', title: 'Paid Bill', amount: 50, dueDate: '2026-09-30', status: 'PAID' },
      { id: 'inv-2', title: 'Paid Overdue Bill', amount: 120, dueDate: '2026-09-10', status: 'PAID' },
      { id: 'inv-3', title: 'Unpaid Today Bill', amount: 80, dueDate: '2026-09-30', status: 'PENDING' },
    ];
    assert.deepEqual(getUrgentBills(sampleInvoices, today).map((i) => i.id), ['inv-3']);
    const monthPaidCheck = getUnpaidForMonth(sampleInvoices, '2026-09');
    assert.deepEqual(monthPaidCheck.monthItems.map((i) => i.id), ['inv-3']);
    assert.equal(monthPaidCheck.carryOverItems.length, 0);
    assert.equal(isOverdueItem(sampleInvoices[1], today), false, 'a paid bill is settled even when past due');
    console.log('✓ Test 2: PAID counts as settled; paid rows are excluded from urgent and unpaid sets');

    // --- 3. Carry-over separates earlier unpaid bills from the selected month ---
    const carryOverInvoices: BaseAlertInvoice[] = [
      { id: 'b-aug', title: 'August Electricity', amount: 150, dueDate: '2026-08-20', status: 'PENDING' },
      { id: 'b-sep', title: 'September Internet', amount: 40, dueDate: '2026-09-15', status: 'PENDING' },
      { id: 'b-oct', title: 'October Water', amount: 35, dueDate: '2026-10-05', status: 'PENDING' },
    ];
    const sepResult = getUnpaidForMonth(carryOverInvoices, '2026-09');
    assert.deepEqual(sepResult.monthItems.map((i) => i.id), ['b-sep']);
    assert.equal(sepResult.monthTotal, 40);
    assert.deepEqual(sepResult.carryOverItems.map((i) => i.id), ['b-aug']);
    assert.equal(sepResult.carryOverTotal, 150);

    const octResult = getUnpaidForMonth(carryOverInvoices, '2026-10');
    assert.deepEqual(octResult.monthItems.map((i) => i.id), ['b-oct']);
    assert.equal(octResult.carryOverItems.length, 2);
    assert.equal(octResult.carryOverTotal, 190);
    console.log('✓ Test 3: carry-over items are the unpaid dates before the selected month');

    // --- 4. Subscriptions count like any other upcoming payment ---
    const mixedTypeInvoices: BaseAlertInvoice[] = [
      { id: 'sub-1', title: 'Netflix', amount: 15.99, dueDate: '2026-09-30', status: 'PENDING', type: 'SUBSCRIPTION' },
      { id: 'bill-1', title: 'Rent', amount: 800, dueDate: '2026-09-30', status: 'PENDING', type: 'BILL' },
      { id: 'sub-past', title: 'Spotify', amount: 9.99, dueDate: '2026-08-10', status: 'PENDING', type: 'SUBSCRIPTION' },
    ];
    assert.equal(getUrgentBills(mixedTypeInvoices, today).length, 3);
    const monthSubs = getUnpaidForMonth(mixedTypeInvoices, '2026-09');
    assert.equal(monthSubs.monthItems.length, 2);
    assert.equal(monthSubs.monthTotal, 815.99);
    assert.equal(monthSubs.carryOverTotal, 9.99);
    console.log('✓ Test 4: subscriptions are included in urgent, month and carry-over totals');

    // --- 5. Distinct badge count deduplicates urgent ∪ month ∪ carry-over ---
    const overlapInvoices: BaseAlertInvoice[] = [
      { id: 'A', title: 'Bill A', amount: 10, dueDate: '2026-09-30', status: 'PENDING' },
      { id: 'B', title: 'Bill B', amount: 20, dueDate: '2026-08-15', status: 'OVERDUE' },
      { id: 'C', title: 'Bill C', amount: 30, dueDate: '2026-09-10', status: 'PENDING' },
      { id: 'D', title: 'Bill D', amount: 40, dueDate: '2026-09-25', status: 'PENDING' },
      { id: 'E', title: 'Bill E', amount: 50, dueDate: '2026-09-28', status: 'PENDING' },
      { id: 'F', title: 'Bill F', amount: 60, dueDate: '2026-10-02', status: 'PENDING' },
      { id: 'G', title: 'Bill G', amount: 70, dueDate: '2026-09-15', status: 'PAID' },
    ];
    const summary = getAlertSummary(overlapInvoices, '2026-09', today);
    assert.equal(summary.urgentBills.length, 6);
    assert.equal(summary.monthItems.length, 4);
    assert.equal(summary.carryOverItems.length, 1);
    assert.equal(summary.distinctCount, 6);
    assert.equal(getAlertCount(overlapInvoices, '2026-09', today), 6);
    assert.equal(summary.hasOverdue, true);
    assert.equal(hasOverdueAlerts(overlapInvoices, '2026-09', today), true);
    console.log('✓ Test 5: badge count deduplicates items present in several groups');

    // --- 6. Badge colour, visibility and 99+ cap ---
    const futureOnly: BaseAlertInvoice[] = [
      { id: 'fut-1', title: 'Future Bill', amount: 25, dueDate: '2026-10-01', status: 'PENDING' },
    ];
    const badgeAmber = getAlertBadgeInfo(futureOnly, '2026-10', today);
    assert.equal(badgeAmber.count, 1);
    assert.equal(badgeAmber.countLabel, '1');
    assert.equal(badgeAmber.hasOverdue, false);
    assert.equal(badgeAmber.color, 'amber');

    const overduePresent: BaseAlertInvoice[] = [
      ...futureOnly,
      { id: 'over-1', title: 'Late Bill', amount: 45, dueDate: '2026-09-28', status: 'PENDING' },
    ];
    const badgeRose = getAlertBadgeInfo(overduePresent, '2026-10', today);
    assert.equal(badgeRose.count, 2);
    assert.equal(badgeRose.hasOverdue, true);
    assert.equal(badgeRose.color, 'rose');

    assert.equal(getAlertBadgeInfo([], '2026-09', today).isVisible, false);
    const manyInvoices: BaseAlertInvoice[] = Array.from({ length: 120 }, (_, i) => ({
      id: `inv-many-${i}`,
      title: `Bill ${i}`,
      amount: 10,
      dueDate: '2026-09-30',
      status: 'PENDING',
    }));
    assert.equal(getAlertBadgeInfo(manyInvoices, '2026-09', today).countLabel, '99+');
    console.log('✓ Test 6: badge colour, visibility and 99+ cap');

    // --- 7. Stored OVERDUE is never read: only the date and paid state decide ---
    assert.equal(isOverdueItem({ dueDate: '2026-10-15', status: 'OVERDUE' }, today), false);
    assert.equal(isOverdueItem({ dueDate: '2026-09-29', status: 'PENDING' }, today), true);
    assert.equal(isOverdueItem({ dueDate: '2026-09-29', status: 'PAID' }, today), false);
    const futureStoredOverdue: BaseAlertInvoice = {
      id: 'exp-1',
      title: 'Future but stored overdue',
      amount: 50,
      dueDate: '2026-10-15',
      status: 'OVERDUE',
    };
    const summaryOverdue = getAlertSummary([futureStoredOverdue], '2026-10', today);
    assert.equal(summaryOverdue.hasOverdue, false);
    assert.equal(getAlertBadgeInfo([futureStoredOverdue], '2026-10', today).color, 'amber');
    console.log('✓ Test 7: a stored OVERDUE on a future date is not overdue anywhere');

    // --- 8. One still-to-pay total for the month across Alerts, Calendar and the Overview projection ---
    const stillToPayFixture: BaseAlertInvoice[] = [
      // Legacy local-midnight row: stored 2026-11-30T22:00Z but its calendar date is Dec 1.
      { id: 'dec-1', title: 'Building maintenance', amount: 65, dueDate: '2026-11-30T22:00:00.000Z', status: 'PENDING' },
      { id: 'dec-2', title: 'Rent', amount: 1100, dueDate: '2026-12-01', status: 'PENDING' },
      { id: 'dec-3', title: 'Electricity', amount: 225.7, dueDate: '2026-12-20', status: 'PENDING' },
      { id: 'nov-paid', title: 'Paid late', amount: 90, dueDate: '2026-11-25', status: 'PAID' },
    ];
    const alertsTotal = getUnpaidForMonth(stillToPayFixture, '2026-12').monthTotal;
    const calendar = getMonthBills(stillToPayFixture, '2026-12', '2026-12-01');
    const projection = computeMonthProjection({
      monthKey: '2026-12',
      monthlyBudget: 2800,
      spent: 0,
      planned: [],
      bills: stillToPayFixture.map((inv) => ({
        type: 'BILL',
        amount: inv.amount,
        dueDate: inv.dueDate,
        status: inv.status,
        paidAt: null,
        linkedExpenseDate: null,
      })),
    });
    assert.equal(alertsTotal, 1390.7);
    assert.equal(calendar.monthTotal, 1390.7);
    assert.equal(projection.billsDue, 1390.7);
    assert.equal(projection.committedTotal, 1390.7);
    assert.equal(calendar.overdueCount, 0, 'a bill due today is not overdue, so the total has none overdue');
    console.log('✓ Test 8: a legacy local-midnight date lands in the same month and total everywhere');

    // --- 9. Calendar month stats use the display status, not the stored one ---
    const calendarStats = getMonthBills(
      [
        { id: 'a', title: 'Due today', amount: 10, dueDate: '2026-12-02', status: 'OVERDUE' },
        { id: 'b', title: 'Due yesterday', amount: 20, dueDate: '2026-12-01', status: 'PENDING' },
        { id: 'c', title: 'Paid', amount: 30, dueDate: '2026-12-03', status: 'PAID' },
      ],
      '2026-12',
      '2026-12-02'
    );
    assert.equal(calendarStats.pendingCount, 1);
    assert.equal(calendarStats.overdueCount, 1);
    assert.equal(calendarStats.paidCount, 1);
    assert.equal(calendarStats.pendingTotal, 10);
    assert.equal(calendarStats.overdueTotal, 20);
    assert.equal(calendarStats.paidTotal, 30);
    assert.equal(calendarStats.monthTotal, 30, 'still to pay = pending + overdue');
    console.log('✓ Test 9: calendar month stats derive pending/overdue from the one rule');

    console.log('\n🎉 ALL BILL ALERTS UNIT TESTS PASSED SUCCESSFULLY!\n');
  } catch (err) {
    console.error('❌ Test failed:', err);
    process.exit(1);
  }
}

run();
