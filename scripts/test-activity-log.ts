import assert from 'node:assert/strict';
import { en } from '../src/lib/i18n/dictionaries/en';
import { el } from '../src/lib/i18n/dictionaries/el';
import { encodeActivityDetails, renderActivityDetails } from '../src/lib/activity-log';

function run() {
  // 1. Old plain-text English entries render unchanged in both languages
  const legacy = 'Created new wallet "Home"';
  assert.equal(renderActivityDetails(legacy, en), legacy);
  assert.equal(renderActivityDetails(legacy, el), legacy);

  // 2. Malformed JSON or JSON without a known key falls back to raw string
  const rawJson = '{"foo":"bar"}';
  assert.equal(renderActivityDetails(rawJson, en), rawJson);
  assert.equal(renderActivityDetails(rawJson, el), rawJson);
  assert.equal(renderActivityDetails('{broken', el), '{broken');

  // 3. New structured entries render in the reader's language (el & en)
  const expensePayload = encodeActivityDetails('EXPENSE_ADDED', {
    user: 'Alex',
    title: 'Coffee',
    amount: '3.50',
  });
  const enExpense = renderActivityDetails(expensePayload, en);
  const elExpense = renderActivityDetails(expensePayload, el);
  assert.ok(enExpense.includes('Alex') && enExpense.includes('Coffee') && enExpense.includes('3.50'));
  assert.ok(elExpense.includes('Alex') && elExpense.includes('Coffee') && elExpense.includes('3.50'));
  assert.notEqual(enExpense, elExpense);

  // 4. Role parameter translates to the reader's language
  const joinPayload = encodeActivityDetails('MEMBER_JOINED_CODE', {
    user: 'Maria',
    code: 'ABC123',
    role: 'MEMBER',
  });
  const enJoin = renderActivityDetails(joinPayload, en);
  const elJoin = renderActivityDetails(joinPayload, el);
  assert.ok(enJoin.includes('Member'), `Expected English role in: ${enJoin}`);
  assert.ok(elJoin.includes('Μέλος'), `Expected Greek role in: ${elJoin}`);

  // 5. General savings uses the new glossary term in both languages
  const depositGeneral = encodeActivityDetails('SAVINGS_DEPOSIT_GENERAL', {
    user: 'Alex',
    amount: '100.00',
  });
  assert.ok(renderActivityDetails(depositGeneral, en).includes('Savings without a goal'));
  assert.ok(renderActivityDetails(depositGeneral, el).includes('Αποταμίευση χωρίς στόχο'));

  // 6. Goal creation uses Goal / Στόχος
  const goalCreated = encodeActivityDetails('SAVINGS_BUCKET_CREATED', {
    user: 'Alex',
    name: 'Holidays',
  });
  assert.ok(renderActivityDetails(goalCreated, en).toLowerCase().includes('goal'));
  assert.ok(renderActivityDetails(goalCreated, el).includes('στόχο'));

  // 7. No leftover jargon in any activityDetails template
  for (const [k, v] of Object.entries(el.activityDetails)) {
    assert.ok(!/κουμπαρά/i.test(v), `Leftover κουμπαρά in el.activityDetails.${k}: ${v}`);
    assert.ok(!/πορτοφολ/i.test(v), `Leftover πορτοφόλι in el.activityDetails.${k}: ${v}`);
    assert.ok(!/τιμολόγ/i.test(v), `Leftover τιμολόγιο in el.activityDetails.${k}: ${v}`);
    assert.ok(!/μπόνους/i.test(v), `Leftover μπόνους in el.activityDetails.${k}: ${v}`);
  }

  // 8. A non-member author carried by an import renders as "(by X)" / "(από X)", in the reader's language
  const authored = JSON.stringify({
    key: 'EXPENSE_ADDED',
    params: { user: 'Alex', title: 'Coffee', amount: '3.50', by: 'Departed Member' },
  });
  const enAuthored = renderActivityDetails(authored, en);
  const elAuthored = renderActivityDetails(authored, el);
  assert.ok(enAuthored.endsWith('(by Departed Member)'), `English author suffix: ${enAuthored}`);
  assert.ok(elAuthored.endsWith('(από Departed Member)'), `Greek author suffix: ${elAuthored}`);

  console.log('test-activity-log: ALL PASSED');
}

run();
