import assert from 'node:assert/strict';
import { buildPaymentsCalendar, PAYMENTS_CALENDAR_HREF, paymentsDisplayFromQuery } from '../src/lib/payments-calendar';
import { buildUpcomingPayments } from '../src/lib/upcoming-payments';
import { calendarFeedFromWallet } from '../src/lib/ics-generator';
import nextConfig from '../next.config';

/*
 * The Payments calendar view and the .ics feed, without a server or database: the month grid is
 * built from the upcoming-payments read model, /calendar redirects to it, and the feed carries
 * one-off (planned) payments next to bills and subscriptions.
 */
async function run() {
  console.log('🧪 Starting payments calendar suite...\n');

  const model = buildUpcomingPayments({
    monthKey: '2026-12',
    today: '2026-12-10',
    invoices: [
      { id: 'rent', title: 'Rent', amount: 650, type: 'BILL', dueDate: '2026-12-01', status: 'PENDING' },
      { id: 'netflix', title: 'Netflix', amount: 12.99, type: 'SUBSCRIPTION', dueDate: '2026-12-15', status: 'PENDING', seriesId: 's1' },
      { id: 'power', title: 'Power', amount: 80, type: 'BILL', dueDate: '2026-12-15', status: 'PENDING' },
      { id: 'paid', title: 'Water', amount: 20, type: 'BILL', dueDate: '2026-12-20', status: 'PAID' },
      { id: 'old', title: 'Old phone', amount: 30, type: 'BILL', dueDate: '2026-11-20', status: 'PENDING' },
      { id: 'next', title: 'Insurance', amount: 300, type: 'BILL', dueDate: '2027-01-05', status: 'PENDING' },
    ],
    plannedExpenses: [
      { id: 'gift', title: 'Gift', amount: 40, expectedDate: '2026-12-24', status: 'PENDING' },
    ],
  });

  const cal = buildPaymentsCalendar(model, '2026-12');
  // December 2026 starts on a Tuesday: the grid starts on Monday 30 Nov and ends on Sunday 3 Jan.
  assert.equal(cal.weeks[0][0].date, '2026-11-30');
  assert.equal(cal.weeks[0][0].inMonth, false);
  assert.equal(cal.weeks[0][1].date, '2026-12-01');
  assert.equal(cal.weeks.at(-1)!.at(-1)!.date, '2027-01-03');
  assert.ok(cal.weeks.every((w) => w.length === 7));
  console.log('✓ Test 1: Monday-first grid covers the whole month');

  const day = (d: string) => cal.weeks.flat().find((c) => c.date === d)!;
  assert.deepEqual(day('2026-12-15').payments.map((p) => p.id), ['netflix', 'power']);
  assert.equal(day('2026-12-15').total, 92.99);
  assert.deepEqual(day('2026-12-24').payments.map((p) => p.source), ['PLANNED']);
  assert.equal(day('2026-12-20').payments.length, 0, 'settled payments are not on the calendar');
  assert.equal(day('2026-12-01').hasOverdue, true);
  assert.equal(day('2026-12-10').isToday, true);
  assert.equal(day('2026-11-30').payments.length, 0, 'days outside the month stay empty');
  assert.equal(day('2027-01-03').payments.length, 0);
  assert.equal(cal.weeks.flat().some((c) => c.payments.some((p) => p.id === 'old')), false, 'carry-over sits on its own day, not this month');
  assert.equal(cal.daysWithPayments, 3);
  console.log('✓ Test 2: payments land on their due calendar day');

  assert.equal(cal.defaultDay, '2026-12-10', 'current month opens on today');
  assert.equal(buildPaymentsCalendar(model, '2027-01').defaultDay, '2027-01-05', 'other months open on their first payment');
  assert.equal(buildPaymentsCalendar(model, '2027-03').defaultDay, null);
  console.log('✓ Test 3: the day list opens on a sensible day');

  assert.equal(paymentsDisplayFromQuery('calendar'), 'calendar');
  assert.equal(paymentsDisplayFromQuery(null), 'list');
  assert.equal(paymentsDisplayFromQuery('nope'), 'list');
  const redirects = await nextConfig.redirects!();
  const calendar = redirects.find((r) => r.source === '/calendar');
  assert.ok(calendar, '/calendar has a redirect');
  assert.equal(calendar.destination, PAYMENTS_CALENDAR_HREF);
  assert.equal(PAYMENTS_CALENDAR_HREF, '/payments?display=calendar');
  assert.equal((calendar as { permanent?: boolean }).permanent, true);
  console.log('✓ Test 4: /calendar permanently redirects to the calendar view');

  const feed = calendarFeedFromWallet(
    {
      name: 'Home',
      currency: 'EUR',
      invoices: [
        { id: 'rent', seriesId: 'r', title: 'Rent', amount: 650, type: 'BILL', dueDate: new Date('2026-12-01T00:00:00Z'), status: 'PENDING', category: { name: 'Housing' } },
      ],
      plannedExpenses: [
        { id: 'gift', title: 'Gift, big', amount: 40, expectedDate: new Date('2026-12-24T00:00:00Z'), status: 'PENDING', notes: null, category: null },
        { id: 'done', title: 'Done', amount: 5, expectedDate: new Date('2026-12-02T00:00:00Z'), status: 'REALIZED', notes: null, category: null },
      ],
    },
    '2026-12-10'
  );
  assert.match(feed, /UID:bill-rent@aurabudget\.app/, 'bills keep their UID');
  assert.match(feed, /UID:planned-gift@aurabudget\.app\r\nDTSTAMP:\d+T\d+Z\r\nDTSTART;VALUE=DATE:20261224/, 'one-off payment on its day');
  assert.match(feed, /SUMMARY:📅 \[DUE\] Gift\\, big \(EUR 40\.00\)/);
  assert.doesNotMatch(feed, /planned-done/, 'realized one-off payments leave the feed');
  const plannedEvent = feed.split('BEGIN:VEVENT').find((e) => e.includes('planned-gift'))!;
  assert.doesNotMatch(plannedEvent, /RRULE/, 'one-off payments never repeat');
  assert.match(plannedEvent, /BEGIN:VALARM/);
  assert.equal(feed.match(/BEGIN:VEVENT/g)!.length, 2);
  console.log('✓ Test 5: the .ics feed carries pending one-off payments');

  const overdue = calendarFeedFromWallet(
    { name: 'Home', currency: 'EUR', invoices: [], plannedExpenses: [{ id: 'late', title: 'Late', amount: 1, expectedDate: '2026-12-01', status: 'PENDING' }] },
    '2026-12-10'
  );
  assert.match(overdue, /\[OVERDUE\] Late/);
  console.log('✓ Test 6: a past-due one-off payment is overdue in the feed');

  console.log('\n🎉 All payments calendar tests passed!');
}

run().catch((err) => {
  console.error('❌ Payments calendar test failed:', err);
  process.exit(1);
});
