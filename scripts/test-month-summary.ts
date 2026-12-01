import assert from 'node:assert/strict';
import { computeMonthSummary, type MonthSummaryInput } from '../src/lib/month-summary';

/**
 * DB-free month summary tests. Run under both TZ=Europe/Athens and TZ=UTC: the module reads every
 * domain date through the shared calendar-date helper, so the process timezone must not matter.
 */

const round2 = (x: number) => Math.round(x * 100) / 100;

/** A €2,300 month (budget + boost + bonus) with everyday spending, a settled bill, savings and carry-over. */
function baseInput(overrides: Partial<MonthSummaryInput> = {}): MonthSummaryInput {
  return {
    monthKey: '2026-09',
    today: '2026-09-10',
    monthlyBudget: 2000,
    bonus: 100,
    categories: [
      { id: 'cat-food', name: 'Groceries', color: '#10b981', icon: 'ShoppingCart', monthlyLimit: 600 },
      { id: 'cat-home', name: 'Home', color: '#3b82f6', icon: 'Home', monthlyLimit: 1000 },
      { id: 'cat-subs', name: 'Subscriptions', color: '#ec4899', icon: 'Film', monthlyLimit: null },
    ],
    expenses: [
      { amount: 450, categoryId: 'cat-food' },
      { amount: 80, categoryId: 'cat-home', invoiceId: 'inv-electricity' },
      { amount: 120, categoryId: 'cat-food', plannedExpenseId: 'planned-furniture', savingsFundedAmount: 40 },
    ],
    bills: [
      { type: 'SUBSCRIPTION', amount: 30, dueDate: '2026-09-20T00:00:00.000Z', status: 'PENDING', paidAt: null, linkedExpenseDate: null, categoryId: 'cat-subs' },
      { type: 'BILL', amount: 300, dueDate: '2026-09-25T00:00:00.000Z', status: 'PENDING', paidAt: null, linkedExpenseDate: null, categoryId: 'cat-home' },
      { type: 'BILL', amount: 150, dueDate: '2026-08-05T00:00:00.000Z', status: 'PENDING', paidAt: null, linkedExpenseDate: null, categoryId: 'cat-home' },
      { type: 'BILL', amount: 80, dueDate: '2026-09-05T00:00:00.000Z', status: 'PAID', paidAt: '2026-09-06T10:00:00.000Z', linkedExpenseDate: '2026-09-06T10:00:00.000Z', categoryId: 'cat-home' },
    ],
    planned: [
      { amount: 200, expectedDate: '2026-09-28T00:00:00.000Z', status: 'PENDING', fundedAmount: 50, categoryId: 'cat-food' },
    ],
    savings: { deposited: 150, savingsDue: 70, boost: 200 },
    ...overrides,
  };
}

function run() {
  console.log('🧪 Starting month summary test suite...\n');

  try {
    // 1. One summary: free to spend is unclamped and every figure comes from the projection.
    const summary = computeMonthSummary(baseInput());

    // spent = 450 + (120 − 40 savings-funded) + 80 = 610
    assert.equal(summary.spent, 610);
    assert.equal(summary.saved, 150);
    // still to pay = subscription 30 + bill 300 + carried-over bill 150 + planned (200 − 50) + savings due 70
    assert.equal(summary.stillToPay, 700);
    // free to spend = 2000 + 200 boost + 100 bonus − 610 spent − 150 saved − 700 still to pay
    assert.equal(summary.freeToSpend, 840);
    assert.equal(summary.freeToSpend, summary.projection.projectedRemaining);
    assert.equal(summary.isForecast, false);
    assert.equal(summary.asOf, '2026-09-10');
    assert.equal(summary.dailyFreeToSpend, 42); // 840 over the 20 days left
    console.log('✓ Test 1: free to spend, still to pay, spent, saved');

    // 2. An over-budget month keeps a negative free to spend instead of clamping at 0.
    const over = computeMonthSummary(
      baseInput({
        monthlyBudget: 500,
        bonus: 0,
        savings: { deposited: 0, savingsDue: 0, boost: 0 },
        expenses: [{ amount: 600, categoryId: 'cat-food' }],
        bills: [],
        planned: [],
      })
    );
    assert.equal(over.freeToSpend, -100);
    assert.equal(over.projection.isOverBudget, true);
    assert.equal(over.projection.overBy, 100);
    console.log('✓ Test 2: over-budget free to spend is negative, not clamped');

    // 3. A later month is a forecast: same figures, no pace verdict.
    const forecast = computeMonthSummary(baseInput({ monthKey: '2026-10', today: '2026-09-10' }));
    assert.equal(forecast.isForecast, true);
    assert.equal(forecast.pace.verdict, 'none');
    assert.equal(forecast.pace.reason, 'forecast');
    console.log('✓ Test 3: a future month is a forecast');

    // 4. Rounding: cents stay stable and category totals add up to the month's spent.
    const cents = computeMonthSummary(
      baseInput({
        monthlyBudget: 1000,
        bonus: 0,
        savings: undefined,
        bills: [],
        planned: [],
        expenses: [
          { amount: 0.1, categoryId: 'cat-food' },
          { amount: 0.2, categoryId: 'cat-food' },
          { amount: 33.335, categoryId: 'cat-home', savingsFundedAmount: 3.335 },
        ],
      })
    );
    assert.equal(cents.spent, 30.3);
    assert.equal(round2(cents.categories.reduce((sum, c) => sum + c.spent, 0)), cents.spent);
    assert.equal(cents.freeToSpend, 969.7);
    console.log('✓ Test 4: cents are rounded once and category totals match the month');

    // 5. Per-category spent and still due: an unpaid bill or planned expense is visible in its category,
    // a settled one is spent instead, and a bill carried over from an earlier month is still due here.
    const category = (id: string) => summary.categories.find((c) => c.id === id)!;
    assert.equal(category('cat-food').spent, 530); // 450 everyday + (120 − 40 funded)
    assert.equal(category('cat-food').stillDue, 150); // planned 200 − 50 funded
    assert.equal(category('cat-home').spent, 80); // the settled bill's expense
    assert.equal(category('cat-home').stillDue, 450); // 300 due in month + 150 carried over
    assert.equal(category('cat-subs').spent, 0);
    assert.equal(category('cat-subs').stillDue, 30);
    // Limit percentages count what is still due, so an untouched category with a big bill is not 0%.
    assert.equal(category('cat-food').percentage, 113); // (530 + 150) / 600
    assert.equal(category('cat-home').percentage, 53); // (80 + 450) / 1000
    assert.equal(category('cat-subs').percentage, 0); // no limit
    assert.equal(round2(summary.categories.reduce((sum, c) => sum + c.stillDue, 0)), 630); // + €70 savings due = €700
    assert.equal(round2(summary.categories.reduce((sum, c) => sum + c.stillDue, 0) + summary.projection.savingsDue), summary.stillToPay);
    console.log('✓ Test 5: per-category spent and still due, carry-over and limits');

    // 6. Expenses without a category and payments for a later month stay out of the categories.
    const uncategorised = computeMonthSummary(
      baseInput({
        expenses: [{ amount: 50, categoryId: null }],
        bills: [
          { type: 'BILL', amount: 999, dueDate: '2026-10-02T00:00:00.000Z', status: 'PENDING', paidAt: null, linkedExpenseDate: null, categoryId: 'cat-home' },
        ],
        planned: [
          { amount: 999, expectedDate: '2026-10-02T00:00:00.000Z', status: 'PENDING', categoryId: 'cat-food' },
        ],
        savings: undefined,
      })
    );
    assert.equal(uncategorised.spent, 50);
    assert.equal(uncategorised.categories.reduce((sum, c) => sum + c.stillDue, 0), 0);
    assert.equal(uncategorised.stillToPay, 0);
    console.log('✓ Test 6: uncategorised money and later months stay out of the categories');

    // 7. Settling the rent on the 1st is not everyday spending: it never turns the pace red.
    const rentPaid = (today: string) =>
      computeMonthSummary({
        monthKey: '2026-09',
        today,
        monthlyBudget: 2000,
        categories: [],
        expenses: [
          { amount: 1100, invoiceId: 'inv-rent' },
          { amount: 100, categoryId: null },
        ],
        bills: [
          {
            type: 'BILL',
            amount: 1100,
            dueDate: '2026-09-01T00:00:00.000Z',
            status: 'PAID',
            paidAt: '2026-09-01T08:00:00.000Z',
            linkedExpenseDate: '2026-09-01T08:00:00.000Z',
          },
        ],
        planned: [],
      });
    const onTheFirst = rentPaid('2026-09-01');
    assert.equal(onTheFirst.pace.verdict, 'none');
    assert.equal(onTheFirst.pace.reason, 'beforeFirstVerdictDay');
    assert.equal(onTheFirst.pace.everydaySpent, 100); // the rent expense does not count
    assert.equal(onTheFirst.pace.everydayAllowance, 900); // €2,000 − €1,100 rent, whatever is left for everyday money
    console.log('✓ Test 7: rent settled on the 1st is not everyday spending and gets no verdict');

    // 8. The first verdict is on day 5; it compares everyday spending with the allowance for the days passed.
    const paceOnDay = (day: number, everyday: number) =>
      computeMonthSummary({
        monthKey: '2026-09',
        today: `2026-09-${String(day).padStart(2, '0')}`,
        monthlyBudget: 2000,
        categories: [],
        expenses: [
          { amount: 1100, invoiceId: 'inv-rent' },
          { amount: everyday, categoryId: null },
        ],
        bills: [
          {
            type: 'BILL',
            amount: 1100,
            dueDate: '2026-09-01T00:00:00.000Z',
            status: 'PAID',
            paidAt: '2026-09-01T08:00:00.000Z',
            linkedExpenseDate: '2026-09-01T08:00:00.000Z',
          },
        ],
        planned: [],
      });

    const day4 = paceOnDay(4, 900);
    assert.equal(day4.pace.verdict, 'none'); // would be 'over' on a later day
    assert.equal(day4.pace.reason, 'beforeFirstVerdictDay');

    const day5 = paceOnDay(5, 100);
    assert.equal(day5.pace.verdict, 'onPace');
    assert.equal(day5.pace.reason, null);
    assert.equal(day5.pace.allowanceToDate, 150); // €900 × 5/30
    assert.equal(day5.pace.daysPassed, 5);
    assert.equal(day5.pace.daysInMonth, 30);

    const ahead = paceOnDay(10, 400); // 400 > 300, still under the €900 allowance
    assert.equal(ahead.pace.verdict, 'ahead');
    assert.equal(ahead.pace.allowanceToDate, 300);

    const overAllowance = paceOnDay(10, 1100); // above the whole month's allowance
    assert.equal(overAllowance.pace.verdict, 'over');
    assert.equal(overAllowance.pace.everydaySpent, 1100);
    assert.equal(overAllowance.pace.everydayAllowance, 900);
    console.log('✓ Test 8: no verdict before day 5, then on pace / ahead / over');

    // 9. Everyday allowance excludes every upcoming payment and goal amount, settled or not.
    const committed = computeMonthSummary(
      baseInput({
        today: '2026-09-30',
        expenses: [
          { amount: 450, categoryId: 'cat-food' }, // everyday
          { amount: 80, invoiceId: 'inv-bill' }, // the settled bill below
          { amount: 40, invoiceId: 'inv-sub' }, // the settled subscription below
        ],
        bills: [
          // still due: subscription 30 + bill 300, plus a carried-over bill 150
          { type: 'SUBSCRIPTION', amount: 30, dueDate: '2026-09-20T00:00:00.000Z', status: 'PENDING', paidAt: null, linkedExpenseDate: null },
          { type: 'BILL', amount: 300, dueDate: '2026-09-25T00:00:00.000Z', status: 'PENDING', paidAt: null, linkedExpenseDate: null },
          { type: 'BILL', amount: 150, dueDate: '2026-08-05T00:00:00.000Z', status: 'PENDING', paidAt: null, linkedExpenseDate: null },
          // settled this month: 80 (bill) and a 40 subscription, both through their linked expense
          { type: 'BILL', amount: 80, dueDate: '2026-09-05T00:00:00.000Z', status: 'PAID', paidAt: '2026-09-06T10:00:00.000Z', linkedExpenseDate: '2026-09-06T10:00:00.000Z' },
          { type: 'SUBSCRIPTION', amount: 40, dueDate: '2026-09-02T00:00:00.000Z', status: 'PAID', paidAt: '2026-09-02T10:00:00.000Z', linkedExpenseDate: '2026-09-02T10:00:00.000Z' },
        ],
        planned: [
          { amount: 200, expectedDate: '2026-09-28T00:00:00.000Z', status: 'PENDING', fundedAmount: 50 },
        ],
        savings: { deposited: 150, savingsDue: 70, boost: 200 },
      })
    );
    // €2,300 in − €970 that is not everyday money (settled 80 + 40 subscription, still-due bill 300 +
    // subscription 30 + carried-over 150 + planned 150 + savings due 70 + savings deposited 150)
    assert.equal(committed.pace.everydaySpent, 450);
    assert.equal(committed.pace.everydayAllowance, 1330);
    assert.equal(committed.pace.verdict, 'onPace'); // 450 of 1,330 over a full month
    console.log('✓ Test 9: the everyday allowance excludes every payment and goal amount');

    // 10. A past month is judged over its full length; a future month has no verdict.
    const past = computeMonthSummary(baseInput({ monthKey: '2026-08', today: '2026-09-10' }));
    assert.equal(past.pace.daysPassed, 31);
    assert.equal(past.pace.reason, null);
    assert.equal(past.dailyFreeToSpend, null, 'a month that is over has no per-day figure');
    const future = computeMonthSummary(baseInput({ monthKey: '2026-10', today: '2026-09-10' }));
    assert.equal(future.pace.verdict, 'none');
    assert.equal(future.pace.reason, 'forecast');
    assert.equal(future.pace.allowanceToDate, 0);
    assert.equal(typeof future.dailyFreeToSpend, 'number', 'a forecast still spreads over its days');
    console.log('✓ Test 10: past months are judged in full, future months get no verdict');

    // 11. Legacy rows stored at a local midnight are read as their Athens calendar day, in both timezones.
    const localMidnight = computeMonthSummary({
      monthKey: '2026-09',
      today: '2026-09-30',
      monthlyBudget: 1000,
      categories: [{ id: 'cat-home', name: 'Home', color: '#3b82f6', icon: 'Home' }],
      expenses: [],
      bills: [
        // 2026-09-30 00:00 in Athens, stored as the previous UTC evening
        { type: 'BILL', amount: 100, dueDate: '2026-09-29T21:00:00.000Z', status: 'PENDING', paidAt: null, linkedExpenseDate: null, categoryId: 'cat-home' },
        // 2026-10-01 00:00 in Athens: a later month, so not September's problem
        { type: 'BILL', amount: 200, dueDate: '2026-09-30T21:00:00.000Z', status: 'PENDING', paidAt: null, linkedExpenseDate: null, categoryId: 'cat-home' },
      ],
      planned: [],
    });
    assert.equal(localMidnight.stillToPay, 100);
    assert.equal(localMidnight.categories[0].stillDue, 100);
    assert.equal(localMidnight.freeToSpend, 900);
    console.log('✓ Test 11: legacy local-midnight dates land on the right calendar day');

    console.log('\n🎉 All month summary tests passed!\n');
  } catch (error) {
    console.error('❌ Month summary test suite failed:', error);
    process.exitCode = 1;
  }
}

run();
