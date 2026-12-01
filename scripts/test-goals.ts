import assert from 'node:assert/strict';
import {
  computeBucketMonth,
  computeSavingsMonth,
  goalContribution,
  goalMonthsLeft,
  isFreeStandingGoal,
  shouldAutoCloseBucket,
  type SavingsBucketInput,
} from '../src/lib/savings';
import { addMonthsToKey } from '../src/lib/month';

/**
 * DB-free rules of free-standing goals (#12): the suggested monthly amount, how it behaves next to
 * the per-expense rule of linked goals, and the lifecycle rule. Run under two timezones by `pnpm test`.
 */

// Local-time dates so month attribution is the same intent in every timezone.
const d = (y: number, m: number, day = 15) => new Date(y, m - 1, day, 12, 0, 0);

function run() {
  console.log(`🧪 Starting goals unit test suite (TZ=${process.env.TZ ?? 'system'})...\n`);
  const now = new Date(2026, 11, 1, 10, 0, 0); // 2026-12-01 local

  // 1. months left: contributions happen in months M … T−1
  assert.equal(goalMonthsLeft('2026-12', '2027-07'), 7);
  assert.equal(goalMonthsLeft('2026-12', '2026-12'), 0, 'target month itself has no contribution');
  assert.equal(goalMonthsLeft('2026-12', '2026-06'), -6, 'past target month');
  assert.equal(goalMonthsLeft('2026-12', null), 0);
  assert.equal(goalMonthsLeft('2026-12', '2026-13'), 0, 'invalid month key');
  console.log('✓ 1. months left before the target month');

  // 2. suggested amount = (target − saved) ÷ months left, rounded up to the cent
  assert.equal(goalContribution(0, 1000, '2026-12', '2027-07'), 142.86, '1000 / 7 rounds up');
  assert.equal(goalContribution(500, 1000, '2026-12', '2027-07'), 71.43, '500 / 7 rounds up');
  assert.equal(goalContribution(1000, 1000, '2026-12', '2027-07'), 0, 'reached → 0');
  assert.equal(goalContribution(1200, 1000, '2026-12', '2027-07'), 0, 'over target → never negative');
  assert.equal(goalContribution(0, 1000, '2027-07', '2027-07'), 0, 'target month → 0');
  assert.equal(goalContribution(0, 1000, '2027-08', '2027-07'), 0, 'past target month → 0');
  assert.equal(goalContribution(0, null, '2026-12', '2027-07'), 0, 'no target → 0');
  console.log('✓ 2. (target − saved) ÷ months left, ceil to the cent, 0 when reached');

  // 3. a free-standing goal's month: own target, suggested amount due, no per-expense allocations
  const holidays: SavingsBucketInput = {
    id: 'hol',
    kind: 'GOAL',
    ledger: [],
    pending: [],
    targetAmount: 1000,
    targetMonth: '2027-07',
  };
  const dec = computeBucketMonth(holidays, '2026-12', now);
  assert.equal(dec.isFreeStanding, true);
  assert.equal(dec.target, 1000);
  assert.equal(dec.contributionDue, 142.86);
  assert.equal(dec.savingsDue, 142.86);
  assert.equal(dec.monthsLeft, 7);
  assert.equal(dec.remainingToTarget, 1000);
  assert.equal(dec.allocations.length, 0);
  console.log('✓ 3. free-standing goal reports its own target and suggested amount for the month');

  // 4. a deposit satisfies the month; the suggestion stays start-of-month based, next month recalculates
  const ledger = [{ type: 'DEPOSIT', amount: 142.86, date: d(2026, 12, 3) }];
  const paid = computeBucketMonth({ ...holidays, ledger }, '2026-12', now);
  assert.equal(paid.savingsDue, 0, 'this month is satisfied');
  assert.equal(paid.contributionDue, 142.86, 'suggestion is stable inside the month');
  assert.equal(paid.deposited, 142.86);
  const jan = computeBucketMonth({ ...holidays, ledger }, '2027-01', new Date(2027, 0, 2));
  assert.equal(jan.contributionDue, 142.86, '(1000 − 142.86) / 6');
  assert.equal(jan.savingsDue, 142.86);
  console.log('✓ 4. deposits satisfy the month and lower the next suggestion');

  // 5. reached: nothing is due and the remainder never goes negative
  const reached = computeBucketMonth(
    { ...holidays, ledger: [{ type: 'DEPOSIT', amount: 1200, date: d(2026, 11) }] },
    '2026-12',
    now
  );
  assert.equal(reached.savingsDue, 0);
  assert.equal(reached.contributionDue, 0);
  assert.equal(reached.remainingToTarget, 0);
  assert.equal(reached.target, 1000);
  console.log('✓ 5. a reached goal asks for nothing');

  // 6. future months simulate the schedule: the suggestion accumulates month by month
  const feb = computeBucketMonth(holidays, '2027-02', now);
  assert.equal(feb.balanceStart, 285.72, 'Dec + Jan contributions');
  assert.equal(feb.contributionDue, 142.86);
  const july = computeBucketMonth(holidays, '2027-07', now);
  assert.equal(july.contributionDue, 0, 'target month asks for nothing');
  assert.ok(july.balanceStart >= 1000, `simulated balance reaches the target (${july.balanceStart})`);
  console.log('✓ 6. future months simulate the goal schedule and stop at the target month');

  // 7. a goal linked to a payment keeps today's per-expense rule (its target is not used for saving)
  const linked: SavingsBucketInput = {
    id: 'car',
    kind: 'GOAL',
    ledger: [],
    pending: [{ id: 'p', amount: 1200, expectedDate: d(2027, 6) }],
    targetAmount: 5000,
    targetMonth: '2027-06',
  };
  const linkedDec = computeBucketMonth(linked, '2026-12', now);
  assert.equal(linkedDec.isFreeStanding, false);
  assert.equal(linkedDec.target, 1200, 'target is the sum of linked payments');
  assert.equal(linkedDec.contributionDue, 200, '1200 / 6, the per-expense rule');
  assert.equal(linkedDec.savingsDue, 200);
  console.log('✓ 7. a linked goal keeps the per-expense contribution rule');

  // 8. lifecycle: only a bucket a payment created auto-closes when its last payment is gone; a goal
  // the household created directly stays open until they close it, target or no target.
  assert.equal(
    shouldAutoCloseBucket({ kind: 'GOAL', targetAmount: 1000, createdFromPayment: true }, 0),
    false,
    'a target keeps even a payment-linked bucket open'
  );
  assert.equal(
    shouldAutoCloseBucket({ kind: 'GOAL', targetAmount: null, createdFromPayment: true }, 0),
    true,
    'payment-linked, last payment gone'
  );
  assert.equal(
    shouldAutoCloseBucket({ kind: 'GOAL', targetAmount: null, createdFromPayment: true }, 1),
    false,
    'still saving'
  );
  assert.equal(
    shouldAutoCloseBucket({ kind: 'GOAL', targetAmount: null, createdFromPayment: false }, 0),
    false,
    'a goal created directly never auto-closes'
  );
  assert.equal(
    shouldAutoCloseBucket({ kind: 'GENERAL', targetAmount: null, createdFromPayment: false }, 0),
    false,
    'General is permanent'
  );
  assert.equal(isFreeStandingGoal({ kind: 'GOAL', pending: [], targetAmount: 1000 }), true);
  assert.equal(
    isFreeStandingGoal({ kind: 'GOAL', pending: [{ id: 'x', amount: 1, expectedDate: d(2027, 1) }], targetAmount: 1000 }),
    false,
    'a target goal with a linked payment is linked, not free-standing'
  );
  assert.equal(isFreeStandingGoal({ kind: 'GOAL', pending: [], targetAmount: null }), false);
  assert.equal(isFreeStandingGoal({ kind: 'GENERAL', pending: [], targetAmount: 1000 }), false);
  console.log('✓ 8. lifecycle: free-standing goals never auto-close; linked ones keep auto-close');

  // 9. the wallet month figure includes free-standing goal amounts due this month
  const month = computeSavingsMonth([holidays, linked], '2026-12', now);
  assert.equal(month.savingsDue, 142.86 + 200);
  assert.equal(month.buckets[0].savingsDue, 142.86);
  console.log('✓ 9. savingsDue of the month counts free-standing goals');

  // 10. a target without a month is still free-standing, but asks for nothing
  const noDeadline: SavingsBucketInput = { id: 'nd', kind: 'GOAL', ledger: [], pending: [], targetAmount: 500 };
  const nd = computeBucketMonth(noDeadline, '2026-12', now);
  assert.equal(nd.isFreeStanding, true);
  assert.equal(nd.contributionDue, 0);
  assert.equal(nd.savingsDue, 0);
  assert.equal(nd.remainingToTarget, 500);
  assert.equal(shouldAutoCloseBucket({ kind: 'GOAL', targetAmount: 500, createdFromPayment: true }, 0), false);
  console.log('✓ 10. a goal without a deadline never auto-closes and asks for nothing');

  // 11. year rollover is the same rule in both timezones
  const rollover = computeBucketMonth(
    { id: 'r', kind: 'GOAL', ledger: [], pending: [], targetAmount: 300, targetMonth: '2027-02' },
    '2026-12',
    new Date(2026, 11, 31, 23, 30, 0)
  );
  assert.equal(rollover.monthsLeft, 2);
  assert.equal(rollover.contributionDue, 150);
  assert.equal(addMonthsToKey('2026-12', 2), '2027-02');
  console.log('✓ 11. December → February rollover');

  console.log('\n✅ All goal rules passed.');
}

try {
  run();
} catch (err) {
  console.error('❌ Goals unit test failed:', err);
  process.exit(1);
}
