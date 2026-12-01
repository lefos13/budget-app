import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FormattedRfCode } from '../src/components/rf/rf-code-actions';
import {
  RF_CODE_LENGTH,
  extractRfCode,
  formatRfCode,
  isValidRfCode,
  normalizeRfCode,
  rfCodeInputState,
} from '../src/lib/rf-code';

/*
 * Pure RF-code rules: ISO 11649 mod-97 validation, normalization to 25 uppercase characters,
 * readable 4-character grouping, live input feedback, and extraction from DIAS QR payloads and
 * multi-line OCR text (with an optional billed amount).
 *
 * The valid vectors below were checked against the ISO 11649 check-digit rule independently of
 * this module (98 − (body + "RF00" numeric expansion mod 97)).
 */

const VALID = 'RF09539007547034123456789';
const VALID_LETTERS = 'RF71ABC123456789012345678';
const VALID_OTHER = 'RF40123456789012345678901';

// --- Normalization -------------------------------------------------------------------------

assert.equal(normalizeRfCode('  rf09 5390 0754 7034 1234 56789 '), VALID);
assert.equal(normalizeRfCode('rf09539007547034123456789'), VALID, 'uppercases');
assert.equal(normalizeRfCode('RF09-5390-0754-7034-1234-56789'), VALID, 'hyphen grouping is pasted away');
assert.equal(normalizeRfCode('RF09\t5390\n0754 7034 1234 56789'), VALID, 'tabs and newlines are whitespace');
assert.equal(normalizeRfCode('RF09\u00a05390\u00a00754\u00a07034\u00a01234\u00a056789'), VALID, 'non-breaking spaces');
assert.equal(normalizeRfCode('RF09 5390/0754.7034 1234 56789'), VALID, 'unrelated punctuation is ignored');
assert.equal(normalizeRfCode(''), '');
assert.equal(normalizeRfCode('   '), '');

// --- Validation ----------------------------------------------------------------------------

assert.equal(RF_CODE_LENGTH, 25);
assert.equal(isValidRfCode(VALID), true);
assert.equal(isValidRfCode('rf09 5390 0754 7034 1234 56789'), true, 'grouped and lowercase input validates');
assert.equal(isValidRfCode(VALID_LETTERS), true, 'letters are allowed');
assert.equal(isValidRfCode(VALID_OTHER), true);

assert.equal(isValidRfCode(VALID.slice(0, -1) + '8'), false, 'a wrong check digit is refused');
assert.equal(isValidRfCode('RF0053900754703412345678'), false, '24 characters is too short');
assert.equal(isValidRfCode(VALID + '9'), false, '26 characters is too long');
assert.equal(isValidRfCode('DE09539007547034123456789'), false, 'must start with RF');
assert.equal(isValidRfCode(''), false);
assert.equal(isValidRfCode('RF00'), false);

// --- Readable grouping ---------------------------------------------------------------------

assert.equal(formatRfCode(VALID), 'RF09 5390 0754 7034 1234 5678 9', 'every 4 characters from the start');
assert.equal(formatRfCode('rf09539007547034123456789'), 'RF09 5390 0754 7034 1234 5678 9');
assert.equal(formatRfCode('RF0953'), 'RF09 53', 'partial input groups too');
assert.equal(formatRfCode(''), '');

// --- Formatted rendering: a narrow container breaks only between groups --------------------

const formattedMarkup = renderToStaticMarkup(
  React.createElement(FormattedRfCode, { rfCode: VALID, 'data-test': 'rf-formatted' })
);
assert.equal(
  formattedMarkup.replace(/<[^>]+>/g, ''),
  formatRfCode(VALID),
  'the rendered textContent keeps the literal spaces between groups'
);
assert.equal(
  (formattedMarkup.match(/whitespace-nowrap/g) ?? []).length,
  formatRfCode(VALID).split(' ').length,
  'every 4-character group is unbreakable'
);
assert.equal(formattedMarkup.includes('break-all'), false, 'no mid-group break is allowed');
assert.match(formattedMarkup, /data-test="rf-formatted"/, 'the test hook is forwarded');

// --- Live input feedback -------------------------------------------------------------------

assert.deepEqual(rfCodeInputState(''), { value: '', status: 'empty' });
assert.deepEqual(rfCodeInputState('   '), { value: '', status: 'empty' });
assert.deepEqual(rfCodeInputState('rf09 5390'), { value: 'RF095390', status: 'incomplete' });
assert.deepEqual(rfCodeInputState(VALID), { value: VALID, status: 'valid' });
assert.deepEqual(rfCodeInputState('RF09 5390 0754 7034 1234 5678X'), {
  value: 'RF0953900754703412345678X',
  status: 'invalid',
});
assert.deepEqual(rfCodeInputState('RF09539007547034123456788'), {
  value: 'RF09539007547034123456788',
  status: 'invalid',
});
assert.deepEqual(rfCodeInputState(VALID + '0'), { value: VALID + '0', status: 'invalid' }, 'too long');

// --- Extraction: DIAS QR payloads ----------------------------------------------------------

assert.deepEqual(extractRfCode('RF09539007547034123456789'), { rfCode: VALID, amount: null });
assert.deepEqual(extractRfCode('RF09 5390 0754 7034 1234 56789;45.60'), {
  rfCode: VALID,
  amount: 45.6,
});
assert.deepEqual(extractRfCode('https://dias.example/pay?rf=RF09539007547034123456789&amount=42.50'), {
  rfCode: VALID,
  amount: 42.5,
});
assert.deepEqual(extractRfCode('DIAS|RF09539007547034123456789|AMOUNT:1.234,56'), {
  rfCode: VALID,
  amount: 1234.56,
});
assert.deepEqual(extractRfCode('rf09539007547034123456789 EUR 12,34'), {
  rfCode: VALID,
  amount: 12.34,
});
assert.deepEqual(extractRfCode('RF09539007547034123456789|€87'), {
  rfCode: VALID,
  amount: 87,
});

// --- Extraction: printed bill / OCR text ---------------------------------------------------

const ocr = [
  'ΔΗΜΟΣΙΑ ΕΠΙΧΕΙΡΗΣΗ ΗΛΕΚΤΡΙΣΜΟΥ',
  'Αριθμός παροχής: 123456789',
  'Κωδικός RF: RF09 5390 0754 7034 1234 56789',
  'Ποσό πληρωμής: 87,20 €',
  'Λήξη: 05/11/2026',
].join('\n');
assert.deepEqual(extractRfCode(ocr), { rfCode: VALID, amount: 87.2 });

const wrapped = ['Κωδικός RF:', 'RF71 ABC1 2345', '6789 0123 4567 8', 'Σύνολο 1.234,56'].join('\n');
assert.deepEqual(extractRfCode(wrapped), { rfCode: VALID_LETTERS, amount: 1234.56 }, 'a code split over lines');

assert.deepEqual(extractRfCode('ΔΕΗ\nRF09539007547034123456789\nΛήξη 05/11/2026'), {
  rfCode: VALID,
  amount: null,
}, 'a date is not an amount');

// --- Extraction: nothing to find -----------------------------------------------------------

assert.equal(extractRfCode(''), null);
assert.equal(extractRfCode('Δεν υπάρχει κωδικός εδώ'), null);
assert.equal(extractRfCode('RF09539007547034123456788'), null, 'an invalid checksum is not extracted');
assert.equal(extractRfCode('Ποσό 87,20 €'), null, 'an amount alone is not a payment reference');

console.log('✅ rf-code rules passed.');
