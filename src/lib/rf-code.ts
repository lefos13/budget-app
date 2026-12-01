/**
 * RF code rules (Κωδικός RF).
 *
 * A Greek DIAS bill reference is an ISO 11649 "RF" creditor reference: `RF` + 2 check digits +
 * 23 alphanumeric characters (25 in total). The check digits are the mod-97 checksum, so a typo is
 * caught before the household tries to pay. Everything here is pure: no React, no I/O.
 */

export type RfCodeStatus = 'empty' | 'incomplete' | 'invalid' | 'valid';

/** ISO 11649 creditor references are at most 25 characters; Greek DIAS bills use exactly 25. */
export const RF_CODE_LENGTH = 25;

const RF_CODE_PATTERN = /^RF[0-9A-Z]{23}$/;

/**
 * The characters a human can paste into the field: uppercase, whitespace and the usual separators
 * (spaces, non-breaking spaces, tabs, newlines, hyphens, dots, slashes) removed. Anything else is
 * dropped too, so a code copied with a trailing `;` or `|` still normalizes.
 */
export function normalizeRfCode(raw: string): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/** ISO 11649: move the `RFxx` prefix to the end and take the numeric expansion mod 97; 1 is valid. */
function mod97(code: string): number {
  const rearranged = code.slice(4) + code.slice(0, 4);
  let remainder = 0;
  for (const char of rearranged) {
    const codePoint = char.charCodeAt(0);
    const numeric = codePoint >= 65 && codePoint <= 90 ? String(codePoint - 55) : char;
    for (const digit of numeric) {
      remainder = (remainder * 10 + (digit.charCodeAt(0) - 48)) % 97;
    }
  }
  return remainder;
}

/** True only for a 25-character ISO 11649 creditor reference with a valid mod-97 checksum. */
export function isValidRfCode(raw: string): boolean {
  const code = normalizeRfCode(raw);
  if (code.length !== RF_CODE_LENGTH || !RF_CODE_PATTERN.test(code)) return false;
  return mod97(code) === 1;
}

/** The 2 check digits an `RF` body needs, ready for a readable display or a test fixture. */
export function rfCodeCheckDigits(body: string): string {
  const cleaned = normalizeRfCode(body).replace(/^RF\d{2}/, '');
  const remainder = mod97(`${cleaned}RF00`);
  return String(98 - remainder).padStart(2, '0');
}

/** Readable display: uppercase, grouped in fours from the start (`RF09 5390 0754 7034 1234 56789`). */
export function formatRfCode(raw: string): string {
  const code = normalizeRfCode(raw);
  if (!code) return '';
  return code.match(/.{1,4}/g)?.join(' ') ?? '';
}

/**
 * Live feedback while the member types or pastes. A partial code is "incomplete" (never "invalid"),
 * so the field does not shout at someone halfway through 25 characters.
 */
export function rfCodeInputState(raw: string): { value: string; status: RfCodeStatus } {
  const value = normalizeRfCode(raw);
  if (!value) return { value, status: 'empty' };
  if (value.length > RF_CODE_LENGTH) return { value, status: 'invalid' };
  if (value.length < RF_CODE_LENGTH) {
    // Still a possible prefix of "RF…": R, RF, or RF + alphanumerics.
    return /^(R|RF)?[0-9A-Z]*$/.test(value)
      ? { value, status: 'incomplete' }
      : { value, status: 'invalid' };
  }
  return { value, status: isValidRfCode(value) ? 'valid' : 'invalid' };
}

export interface RfCodeExtraction {
  /** Normalized 25-character code. */
  rfCode: string;
  /** The billed amount when the source states one, else null. */
  amount: number | null;
}

/** An RF code inside free text: whitespace and hyphens may group it, and it may wrap lines. */
const RF_CODE_IN_TEXT = /R[\s-]*F(?:[\s-]*[0-9A-Z]){23}/gi;

/** A money token: "1.234,56", "1234.56", "87,20", "120". */
const MONEY_TOKEN = String.raw`\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d+(?:[.,]\d{1,2})?`;

const LABELLED_AMOUNT = new RegExp(
  String.raw`(?:ποσ[όο]|σ[ύυ]νολο|αξ[ίι]α|amount|amt|total|sum|value)\s*[:=]?\s*(?:€|eur)?\s*(${MONEY_TOKEN})`,
  'iu'
);
const CURRENCY_BEFORE_AMOUNT = new RegExp(String.raw`(?:€|eur|euro)\s*(${MONEY_TOKEN})`, 'iu');
const AMOUNT_BEFORE_CURRENCY = new RegExp(String.raw`(${MONEY_TOKEN})\s*(?:€|eur|euro)`, 'iu');
/** Last resort: an unlabelled amount with cents, e.g. "… 45.60" after a code. */
const BARE_CENTS_AMOUNT = /(?<![\d.,])(\d{1,3}(?:[.,]\d{3})+[.,]\d{2}|\d+[.,]\d{2})(?![\d])/;

/** Reads a money token the way a Greek or an English bill prints it. */
function parseAmountToken(token: string): number | null {
  const cleaned = token.trim();
  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  let normalized: string;

  if (lastComma !== -1 && lastDot !== -1) {
    const decimalMark = lastComma > lastDot ? ',' : '.';
    const thousandsMark = decimalMark === ',' ? '.' : ',';
    normalized = cleaned.split(thousandsMark).join('').replace(decimalMark, '.');
  } else if (lastComma === -1 && lastDot === -1) {
    normalized = cleaned;
  } else {
    const mark = lastComma !== -1 ? ',' : '.';
    const parts = cleaned.split(mark);
    // "1.234" is a thousands separator; "87,20" is cents.
    normalized = parts.length > 2 || parts[1]?.length === 3 ? parts.join('') : `${parts[0]}.${parts[1]}`;
  }

  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0 || value >= 1_000_000_000) return null;
  return Math.round(value * 100) / 100;
}

function findAmount(text: string): number | null {
  for (const pattern of [LABELLED_AMOUNT, CURRENCY_BEFORE_AMOUNT, AMOUNT_BEFORE_CURRENCY, BARE_CENTS_AMOUNT]) {
    const match = pattern.exec(text);
    if (!match) continue;
    const amount = parseAmountToken(match[1]);
    if (amount !== null) return amount;
  }
  return null;
}

/**
 * Finds the RF code inside a DIAS QR payload or multi-line OCR text, plus the billed amount when the
 * same text states one. The amount is looked for outside the matched code, so its digits are never
 * mistaken for money.
 */
export function extractRfCode(text: string): RfCodeExtraction | null {
  if (!text) return null;

  const pattern = new RegExp(RF_CODE_IN_TEXT.source, RF_CODE_IN_TEXT.flags);
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    const rfCode = normalizeRfCode(match[0]);
    if (!isValidRfCode(rfCode)) continue;
    const withoutCode = text.slice(0, match.index) + ' '.repeat(match[0].length) + text.slice(match.index + match[0].length);
    return { rfCode, amount: findAmount(withoutCode) };
  }
  return null;
}
