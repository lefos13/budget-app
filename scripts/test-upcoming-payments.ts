import assert from 'node:assert/strict';
import {
  buildUpcomingPayments,
  filterPaymentsByView,
  getPaymentsBadge,
  isPaymentsView,
  type UpcomingPaymentInvoiceInput,
  type UpcomingPaymentPlannedInput,
} from '../src/lib/upcoming-payments';

/*
 * The upcoming-payments read model: one shape for unsettled bills, subscriptions and pending
 * planned expenses, on top of the shared calendar-date and overdue rules. Every input carries an
 * explicit "today" calendar date, so the suite is identical under TZ=Europe/Athens and TZ=UTC.
 */
function run() {
  const currentTz = process.env.TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'default';
  console.log(`🧪 Starting upcoming-payments read model test suite (TZ: ${currentTz})...\n`);

  try {
    const today = '2026-12-10';
    const monthKey = '2026-12';

    const invoices: UpcomingPaymentInvoiceInput[] = [
      {
        id: 'sub-netflix',
        seriesId: 'series-netflix',
        title: 'Netflix',
        amount: 15.99,
        type: 'SUBSCRIPTION',
        dueDate: '2026-12-20',
        status: 'PENDING',
        isRecurring: true,
        recurrenceInterval: 'MONTHLY',
        category: { id: 'cat-fun', name: 'Fun', color: '#6366f1', icon: 'Tv' },
      },
      {
        id: 'bill-rent',
        seriesId: 'series-rent',
        title: 'Rent',
        amount: 1100,
        type: 'BILL',
        dueDate: '2026-12-01',
        status: 'PENDING',
        isRecurring: false,
        recurrenceInterval: 'NONE',
      },
      {
        id: 'bill-today',
        seriesId: 'series-today',
        title: 'Building maintenance',
        amount: 65,
        type: 'BILL',
        dueDate: '2026-12-10',
        status: 'PENDING',
        isRecurring: false,
        recurrenceInterval: 'NONE',
      },
      {
        id: 'bill-overdue',
        seriesId: 'series-overdue',
        title: 'Electricity',
        amount: 40,
        type: 'BILL',
        dueDate: '2026-12-05',
        status: 'PENDING',
        isRecurring: false,
        recurrenceInterval: 'NONE',
      },
      {
        id: 'bill-due-soon',
        seriesId: 'series-soon',
        title: 'Water',
        amount: 25,
        type: 'BILL',
        dueDate: '2026-12-12',
        status: 'OVERDUE',
        isRecurring: false,
        recurrenceInterval: 'NONE',
      },
      {
        id: 'bill-far',
        seriesId: 'series-far',
        title: 'Insurance',
        amount: 60,
        type: 'BILL',
        dueDate: '2026-12-25',
        status: 'PENDING',
        isRecurring: false,
        recurrenceInterval: 'NONE',
      },
      {
        id: 'bill-paid',
        seriesId: 'series-paid',
        title: 'Already paid',
        amount: 999,
        type: 'BILL',
        dueDate: '2026-12-03',
        status: 'PAID',
        isRecurring: false,
        recurrenceInterval: 'NONE',
      },
      {
        // Legacy local-midnight row: stored 2026-11-30T22:00Z, its calendar date in Athens is Dec 1.
        id: 'bill-legacy-midnight',
        seriesId: 'series-legacy',
        title: 'Legacy midnight',
        amount: 65,
        type: 'BILL',
        dueDate: '2026-11-30T22:00:00.000Z',
        status: 'PENDING',
        isRecurring: false,
        recurrenceInterval: 'NONE',
      },
      {
        id: 'bill-carried',
        seriesId: 'series-carried',
        title: 'Carried over bill',
        amount: 30,
        type: 'BILL',
        dueDate: '2026-11-20',
        status: 'PENDING',
        isRecurring: false,
        recurrenceInterval: 'NONE',
      },
      {
        id: 'bill-future-month',
        seriesId: 'series-future',
        title: 'Next month bill',
        amount: 50,
        type: 'BILL',
        dueDate: '2027-01-10',
        status: 'PENDING',
        isRecurring: false,
        recurrenceInterval: 'NONE',
      },
      {
        id: 'bill-weekly-1',
        seriesId: 'series-gym',
        title: 'Gym',
        amount: 10,
        type: 'BILL',
        dueDate: '2026-12-11',
        status: 'PENDING',
        isRecurring: true,
        recurrenceInterval: 'WEEKLY',
      },
      {
        id: 'bill-weekly-2',
        seriesId: 'series-gym',
        title: 'Gym',
        amount: 10,
        type: 'BILL',
        dueDate: '2026-12-18',
        status: 'PENDING',
        isRecurring: true,
        recurrenceInterval: 'WEEKLY',
      },
    ];

    const plannedExpenses: UpcomingPaymentPlannedInput[] = [
      {
        id: 'planned-holidays',
        title: 'Holiday flights',
        amount: 120,
        expectedDate: '2026-12-20',
        status: 'PENDING',
        category: { id: 'cat-travel', name: 'Travel', color: '#10b981', icon: 'Plane' },
        savingsBucketId: 'bucket-holidays',
        savingsBucket: { id: 'bucket-holidays', name: 'Holidays', color: '#10b981', status: 'ACTIVE' },
      },
      {
        id: 'planned-realized',
        title: 'Already spent',
        amount: 500,
        expectedDate: '2026-12-21',
        status: 'REALIZED',
      },
      {
        id: 'planned-carried',
        title: 'Carried over planned cost',
        amount: 45,
        expectedDate: '2026-11-28',
        status: 'PENDING',
      },
      {
        id: 'planned-future',
        title: 'Next year trip',
        amount: 200,
        expectedDate: '2027-02-14',
        status: 'PENDING',
      },
    ];

    const model = buildUpcomingPayments({ invoices, plannedExpenses, monthKey, today });

    // --- 1. One shape, one merged list; paid and realized rows are not upcoming ---
    assert.equal(model.monthKey, '2026-12');
    assert.equal(model.today, today);
    assert.equal(model.items.length, 14, 'paid/realized rows are excluded, every other row is merged');
    assert.equal(model.items.some((p) => p.id === 'bill-paid'), false);
    assert.equal(model.items.some((p) => p.id === 'planned-realized'), false);
    const netflix = model.items.find((p) => p.id === 'sub-netflix')!;
    assert.equal(netflix.source, 'SUBSCRIPTION');
    assert.equal(netflix.key, 'subscription:sub-netflix');
    assert.equal(netflix.title, 'Netflix');
    assert.equal(netflix.amount, 15.99);
    assert.equal(netflix.category?.name, 'Fun');
    const holiday = model.items.find((p) => p.id === 'planned-holidays')!;
    assert.equal(holiday.source, 'PLANNED');
    assert.equal(holiday.key, 'planned:planned-holidays');
    assert.equal(holiday.dueDate, '2026-12-20');
    assert.equal(holiday.goal?.name, 'Holidays');
    assert.equal(holiday.repeatInterval, null);
    assert.equal(netflix.goal, null);
    console.log('✓ Test 1: bills, subscriptions and pending planned expenses merge into one shape');

    // --- 2. Calendar dates, not instants: a legacy Athens midnight is the right day everywhere ---
    const legacy = model.items.find((p) => p.id === 'bill-legacy-midnight')!;
    assert.equal(legacy.dueDate, '2026-12-01');
    assert.equal(legacy.carriedOver, false);
    assert.equal(legacy.overdue, true);
    console.log('✓ Test 2: legacy local-midnight rows are read as their Athens calendar date');

    // --- 3. Overdue is the date rule only; stored OVERDUE/PENDING is never trusted ---
    assert.equal(model.items.find((p) => p.id === 'bill-today')!.overdue, false, 'due today is never overdue');
    assert.equal(model.items.find((p) => p.id === 'bill-overdue')!.overdue, true);
    assert.equal(model.items.find((p) => p.id === 'bill-due-soon')!.overdue, false, 'a stored OVERDUE on a future day is not overdue');
    assert.equal(model.items.find((p) => p.id === 'planned-carried')!.overdue, true);
    console.log('✓ Test 3: overdue comes from the one date rule, not from the stored status');

    // --- 4. Due soon is the next 7 days (the bell badge's other half) ---
    assert.equal(model.items.find((p) => p.id === 'bill-today')!.dueSoon, true);
    assert.equal(model.items.find((p) => p.id === 'bill-due-soon')!.dueSoon, true);
    assert.equal(model.items.find((p) => p.id === 'bill-weekly-1')!.dueSoon, true);
    assert.equal(model.items.find((p) => p.id === 'sub-netflix')!.dueSoon, false, '10 days away is not due soon');
    assert.equal(model.items.find((p) => p.id === 'bill-far')!.dueSoon, false);
    assert.equal(model.summary.overdueCount, 5);
    assert.equal(model.summary.dueSoonCount, 3);
    assert.equal(model.summary.badgeCount, 8);
    console.log('✓ Test 4: due soon covers today through today+7 and never includes overdue rows');

    // --- 5. Carried-over is anything unsettled before the selected month ---
    const carried = model.items.find((p) => p.id === 'bill-carried')!;
    assert.equal(carried.carriedOver, true);
    assert.equal(model.items.find((p) => p.id === 'planned-carried')!.carriedOver, true);
    assert.equal(model.items.find((p) => p.id === 'bill-legacy-midnight')!.carriedOver, false);
    console.log('✓ Test 5: carried-over is due before the first day of the selected month');

    // --- 6. The month view is this month plus everything carried over ---
    const monthView = filterPaymentsByView(model, 'month');
    assert.deepEqual(monthView.map((p) => p.id).sort(), model.monthItems.map((p) => p.id).sort());
    assert.equal(monthView.some((p) => p.id === 'bill-future-month'), false);
    assert.equal(monthView.some((p) => p.id === 'planned-future'), false);
    assert.equal(monthView.some((p) => p.id === 'bill-carried'), true);
    assert.equal(model.summary.monthCount, 12);
    console.log('✓ Test 6: the month view is the selected month plus carry-over, never future months');

    // --- 7. The overdue view is what needs action now: overdue plus due soon ---
    const overdueView = filterPaymentsByView(model, 'overdue');
    assert.equal(overdueView.length, model.summary.badgeCount);
    assert.equal(overdueView.every((p) => p.overdue || p.dueSoon), true);
    assert.equal(overdueView.some((p) => p.id === 'bill-far'), false);
    assert.equal(overdueView.some((p) => p.id === 'bill-today'), true, 'due today belongs to the bell');
    console.log('✓ Test 7: the overdue view is the bell badge set — overdue and due soon');

    // --- 8. Recurrence: subscriptions default to monthly, recurring bills keep their interval ---
    assert.equal(netflix.repeatInterval, 'MONTHLY');
    assert.equal(model.items.find((p) => p.id === 'bill-weekly-1')!.repeatInterval, 'WEEKLY');
    assert.equal(model.items.find((p) => p.id === 'bill-rent')!.repeatInterval, null);
    assert.equal(holiday.repeatInterval, null);
    console.log('✓ Test 8: repeat interval comes from the stored recurrence, only when it repeats');

    // --- 9. Repeating view: one occurrence per series, with the monthly cost ---
    const repeatingView = filterPaymentsByView(model, 'repeating');
    assert.deepEqual(repeatingView.map((p) => p.id), ['bill-weekly-1', 'sub-netflix']);
    assert.equal(repeatingView.some((p) => p.source === 'PLANNED'), false);
    assert.equal(model.summary.repeatingCount, 2);
    // 10 × 52 / 12 + 15.99 = 43.333… + 15.99 = 59.323… → 59.32
    assert.equal(model.summary.monthlyRepeatingCost, 59.32);
    console.log('✓ Test 9: repeating payments collapse per series and report their monthly cost');

    // --- 10. Stable due-date ordering and month totals ---
    const dueDates = model.items.map((p) => p.dueDate);
    assert.deepEqual(dueDates, [...dueDates].sort());
    const monthTotal = model.monthItems.reduce((sum, p) => sum + p.amount, 0);
    assert.equal(model.summary.monthTotal, Math.round(monthTotal * 100) / 100);
    const overdueTotal = model.items.filter((p) => p.overdue).reduce((sum, p) => sum + p.amount, 0);
    assert.equal(model.summary.overdueTotal, Math.round(overdueTotal * 100) / 100);
    console.log('✓ Test 10: items are due-date ordered and month/overdue totals add up');

    // --- 11. Badge: counts the attention set, rose when anything is overdue ---
    const badge = getPaymentsBadge(model);
    assert.equal(badge.count, model.summary.badgeCount);
    assert.equal(badge.countLabel, String(model.summary.badgeCount));
    assert.equal(badge.hasOverdue, true);
    assert.equal(badge.overdueCount, model.summary.overdueCount);
    assert.equal(badge.color, 'rose');
    assert.equal(badge.isVisible, true);
    console.log('✓ Test 11: the bell badge counts the overdue/due-soon set');

    // --- 12. An empty wallet is quiet ---
    const empty = buildUpcomingPayments({ invoices: [], plannedExpenses: [], monthKey, today });
    assert.deepEqual(empty.items, []);
    assert.equal(empty.summary.monthCount, 0);
    assert.equal(empty.summary.badgeCount, 0);
    assert.equal(empty.summary.monthlyRepeatingCost, 0);
    assert.equal(getPaymentsBadge(empty).isVisible, false);
    console.log('✓ Test 12: an empty wallet has zero counts and no badge');

    // --- 13. View parsing is strict ---
    assert.equal(isPaymentsView('month'), true);
    assert.equal(isPaymentsView('overdue'), true);
    assert.equal(isPaymentsView('repeating'), true);
    assert.equal(isPaymentsView('all'), false);
    assert.equal(isPaymentsView(null), false);
    assert.equal(isPaymentsView(''), false);
    console.log('✓ Test 13: only the three view names are accepted');

    console.log('\n🎉 ALL UPCOMING-PAYMENTS READ MODEL TESTS PASSED SUCCESSFULLY!\n');
  } catch (err) {
    console.error('❌ Test failed:', err);
    process.exit(1);
  }
}

run();
