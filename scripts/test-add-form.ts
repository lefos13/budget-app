import assert from 'node:assert/strict';
import {
  addFormTarget,
  canSaveForAddForm,
  defaultAddFormCategory,
  parseAmountInput,
  REPEAT_CHOICES,
  savingsLinkBody,
} from '../src/lib/add-form';

/* Pure rules of the one add form: amount parsing, what a choice is stored as, last-used category. */

// Amount: a decimal keypad can type , or . and sometimes a thousands separator.
assert.equal(parseAmountInput('12.5'), 12.5);
assert.equal(parseAmountInput('12,5'), 12.5);
assert.equal(parseAmountInput(' 12,50 '), 12.5);
assert.equal(parseAmountInput('1.234,56'), 1234.56);
assert.equal(parseAmountInput('1,234.56'), 1234.56);
assert.equal(parseAmountInput('1.234'), 1.23, 'a lone separator is a decimal point; money rounds to cents');
assert.equal(parseAmountInput('0,01'), 0.01);
assert.equal(parseAmountInput('€ 7'), 7);
for (const bad of ['', '   ', 'abc', '0', '0,00', '-5', '1,2,3', '12..5', '1e3', 'Infinity']) {
  assert.equal(parseAmountInput(bad), null, `"${bad}" is not an amount`);
}
assert.equal(parseAmountInput('99999999999'), null, 'absurd amounts are refused');

// Mapping: done → expense; to pay once → planned expense; to pay repeating → repeating series.
assert.equal(addFormTarget('DONE', 'NONE'), 'EXPENSE');
assert.equal(addFormTarget('DONE', 'MONTHLY'), 'EXPENSE', 'a repeat never applies to something already paid');
assert.equal(addFormTarget('TO_PAY', 'NONE'), 'PLANNED');
for (const repeat of ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'] as const) {
  assert.equal(addFormTarget('TO_PAY', repeat), 'SERIES');
}

assert.deepEqual(
  REPEAT_CHOICES.map((c) => c.value),
  ['NONE', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'],
  'Όχι / εβδομάδα / μήνα / 3 μήνες / χρόνο, in that order'
);

// Last used category is pre-selected only while it still exists in this wallet.
const cats = [{ id: 'a' }, { id: 'b' }];
assert.equal(defaultAddFormCategory('b', cats), 'b');
assert.equal(defaultAddFormCategory('gone', cats), '');
assert.equal(defaultAddFormCategory(null, cats), '');
assert.equal(defaultAddFormCategory('a', []), '');

// "Θέλω να μαζεύω χρήματα γι' αυτό": a one-off payment in a later month only.
const today = '2026-12-15';
assert.equal(canSaveForAddForm('TO_PAY', 'NONE', '2027-01-10', today), true);
assert.equal(canSaveForAddForm('TO_PAY', 'NONE', '2027-01-01', today), true, 'any day of a later month');
assert.equal(canSaveForAddForm('TO_PAY', 'NONE', '2026-12-31', today), false, 'same month is not linkable');
assert.equal(canSaveForAddForm('TO_PAY', 'NONE', '2026-11-30', today), false, 'past month');
assert.equal(canSaveForAddForm('TO_PAY', 'MONTHLY', '2027-01-10', today), false, 'a repeating payment has no month');
assert.equal(canSaveForAddForm('DONE', 'NONE', '2027-01-10', today), false, 'already paid');
assert.equal(canSaveForAddForm('TO_PAY', 'NONE', '', today), false);

// The link body: an existing goal, a new one named by the user, or nothing.
assert.deepEqual(savingsLinkBody({ mode: 'EXISTING', bucketId: 'goal-1' }, ''), { bucketId: 'goal-1' });
assert.deepEqual(savingsLinkBody({ mode: 'NEW' }, '  Διακοπές  '), { newBucket: { name: 'Διακοπές' } });
assert.equal(savingsLinkBody({ mode: 'NEW' }, '   '), null, 'a new goal needs a name');
assert.equal(savingsLinkBody({ mode: 'NONE' }, 'Διακοπές'), null);

console.log('✅ add-form rules passed.');
