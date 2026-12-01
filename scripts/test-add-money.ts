import assert from 'node:assert/strict';
import { addMoneyRequest, type AddMoneyInput } from '../src/lib/add-money';
import { canAddMoney, canRemoveMonthAddition } from '../src/lib/roles';

/*
 * Pure rules of the one "Πρόσθεσε χρήματα" action: where the money goes, which route takes it, and
 * who may take back a month addition. No database and no server needed.
 */
const base: Omit<AddMoneyInput, 'destination'> = {
  walletId: 'w1',
  generalId: 'g1',
  goalId: 'b1',
  amount: 250.5,
  month: '2026-09',
  label: '  Μπόνους  ',
  note: '  από τη μαμά  ',
};

// A month addition is a month bonus: never touches the monthly target, keeps its label.
const month = addMoneyRequest({ ...base, destination: 'MONTH' });
assert.deepEqual(month, {
  path: '/api/wallets/w1/bonuses',
  body: { amount: 250.5, month: '2026-09', label: 'Μπόνους' },
});
assert.deepEqual(addMoneyRequest({ ...base, destination: 'MONTH', label: '   ' })?.body, {
  amount: 250.5,
  month: '2026-09',
});

// Savings target without a goal: a budget-neutral adjustment-in on General.
assert.deepEqual(addMoneyRequest({ ...base, destination: 'GENERAL' }), {
  path: '/api/savings/g1/adjust',
  body: { direction: 'IN', amount: 250.5, note: 'από τη μαμά' },
});
assert.deepEqual(addMoneyRequest({ ...base, destination: 'GENERAL', note: '' })?.body, {
  direction: 'IN',
  amount: 250.5,
  note: null,
});

// Savings target with a goal: the same adjustment-in, on the chosen goal's bucket.
assert.deepEqual(addMoneyRequest({ ...base, destination: 'GOAL' }), {
  path: '/api/savings/b1/adjust',
  body: { direction: 'IN', amount: 250.5, note: 'από τη μαμά' },
});

// Anything that cannot be written is refused here too, so the dialog never sends a half request.
for (const bad of [
  { destination: 'GENERAL', generalId: null } as AddMoneyInput,
  { destination: 'GOAL', goalId: undefined } as AddMoneyInput,
]) {
  assert.equal(addMoneyRequest({ ...base, ...bad }), null, JSON.stringify(bad));
}
assert.equal(addMoneyRequest({ ...base, destination: 'MONTH', month: '2026-9' }), null, 'month key must be YYYY-MM');
assert.equal(addMoneyRequest({ ...base, destination: 'MONTH', month: '' }), null);
for (const amount of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
  assert.equal(addMoneyRequest({ ...base, destination: 'MONTH', amount }), null, `amount ${amount}`);
}
assert.equal(addMoneyRequest({ ...base, destination: 'NOWHERE' as never }), null);
console.log('✓ 1. destinations map to the month-bonus and savings-adjust routes; invalid input refused');

/* Roles: a contribution is allowed to everyone who may touch the money (owner + member), never a viewer. */
assert.equal(canAddMoney('OWNER'), true);
assert.equal(canAddMoney('MEMBER'), true);
assert.equal(canAddMoney('VIEWER'), false);
assert.equal(canAddMoney(null), false);
assert.equal(canAddMoney(undefined), false);
assert.equal(canAddMoney('ADMIN'), false);

/*
 * Taking money back: the owner administers the whole month; a member may undo only an addition they
 * made themselves (savings adjustments carry no author, so this is the stricter, authored rule).
 */
assert.equal(canRemoveMonthAddition('OWNER', 'someone-else', 'me'), true);
assert.equal(canRemoveMonthAddition('OWNER', 'me', 'me'), true);
assert.equal(canRemoveMonthAddition('MEMBER', 'me', 'me'), true);
assert.equal(canRemoveMonthAddition('MEMBER', 'someone-else', 'me'), false);
assert.equal(canRemoveMonthAddition('VIEWER', 'me', 'me'), false);
assert.equal(canRemoveMonthAddition('VIEWER', 'someone-else', 'me'), false);
assert.equal(canRemoveMonthAddition(null, 'me', 'me'), false);
console.log('✓ 2. roles: owner + member add; owner removes any, member only their own, viewer never');

console.log('\n✅ All add-money rules pass.');
