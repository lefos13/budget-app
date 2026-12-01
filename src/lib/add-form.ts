/**
 * Pure rules of the one add form (the shell's + button): how a typed amount is read, what a choice
 * is stored as, and which category is pre-selected. No React and no I/O, so they are unit-tested.
 */

export type AddFormKind = 'DONE' | 'TO_PAY';
export type RepeatValue = 'NONE' | 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
/** What the choice is stored as: an Expense, a PlannedExpense or a repeating InvoiceBill series. */
export type AddFormTarget = 'EXPENSE' | 'PLANNED' | 'SERIES';

/** "Επαναλαμβάνεται;" choices in the order the form shows them; labels live in `addForm.repeat.*`. */
export const REPEAT_CHOICES: ReadonlyArray<{ value: RepeatValue }> = [
  { value: 'NONE' },
  { value: 'WEEKLY' },
  { value: 'MONTHLY' },
  { value: 'QUARTERLY' },
  { value: 'YEARLY' },
];

/** Largest amount the form accepts; a typo like an extra run of digits is refused, not stored. */
const MAX_AMOUNT = 1_000_000_000;

/**
 * Reads what a decimal keypad produces. Accepts `,` or `.` as the decimal mark and the other as a
 * thousands separator ("1.234,56", "1,234.56"); a single separator is the decimal mark. Returns
 * null for anything that is not one positive amount, so the caller never guesses.
 */
export function parseAmountInput(raw: string): number | null {
  const cleaned = raw.replace(/[\s€$£ ]/g, '');
  if (!/^\d[\d.,]*$/.test(cleaned)) return null;

  const lastComma = cleaned.lastIndexOf(',');
  const lastDot = cleaned.lastIndexOf('.');
  const decimalAt = Math.max(lastComma, lastDot);
  let normalized: string;
  if (lastComma !== -1 && lastDot !== -1) {
    const thousands = lastComma > lastDot ? '.' : ',';
    normalized = cleaned.split(thousands).join('').replace(',', '.');
  } else if (decimalAt === -1) {
    normalized = cleaned;
  } else {
    const mark = cleaned[decimalAt];
    if (cleaned.split(mark).length > 2) return null;
    normalized = cleaned.replace(mark, '.');
  }

  const value = Math.round(Number(normalized) * 100) / 100;
  return Number.isFinite(value) && value > 0 && value < MAX_AMOUNT ? value : null;
}

export function addFormTarget(kind: AddFormKind, repeat: RepeatValue): AddFormTarget {
  if (kind === 'DONE') return 'EXPENSE';
  return repeat === 'NONE' ? 'PLANNED' : 'SERIES';
}

/** The last used category if it still belongs to the wallet, else none (the General category). */
export function defaultAddFormCategory(lastUsedId: string | null, categories: ReadonlyArray<{ id: string }>): string {
  return lastUsedId && categories.some((c) => c.id === lastUsedId) ? lastUsedId : '';
}

const lastCategoryKey = (walletId: string) => `aura_add_last_category:${walletId}`;

export function readLastCategory(walletId: string): string | null {
  try {
    return window.localStorage.getItem(lastCategoryKey(walletId));
  } catch {
    return null;
  }
}

export function rememberLastCategory(walletId: string, categoryId: string): void {
  try {
    if (categoryId) window.localStorage.setItem(lastCategoryKey(walletId), categoryId);
  } catch {
    /* storage unavailable (private mode): the form just starts on General next time */
  }
}
