import type { TranslationFunction } from './i18n/translator';

export type WalletRole = 'OWNER' | 'MEMBER' | 'VIEWER';

/*
 * The one place a stored role becomes a word. Roles are shown as
 * Ιδιοκτήτης / Μέλος / Θεατής (Owner / Member / Viewer), never as the raw
 * database value; an unknown value is shown as is instead of a missing key.
 */
export function roleLabel(t: TranslationFunction, role: string | null | undefined): string {
  if (!role) return '';
  return t(`roles.${role}`, role);
}

/** Badge colours per role, shared by every surface that shows one. */
export function roleBadgeClass(role: string | null | undefined): string {
  if (role === 'OWNER') {
    return 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800/60';
  }
  if (role === 'MEMBER') {
    return 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/60';
  }
  return 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700';
}

/*
 * Money coming in from outside: both destinations are contributions, so everyone who may change the
 * wallet's money may add them — the owner and members. A viewer never writes anything.
 */
export function canAddMoney(role: string | null | undefined): boolean {
  return role === 'OWNER' || role === 'MEMBER';
}

/*
 * Taking a month addition back. It carries its author, so a member may undo only what they added
 * themselves; the owner administers the whole month and may remove anyone's. Savings adjustments carry
 * no author, so this authored rule is the stricter of the two — always documented by the API test.
 */
export function canRemoveMonthAddition(
  role: string | null | undefined,
  addedByUserId: string | null | undefined,
  currentUserId: string | null | undefined
): boolean {
  if (role === 'OWNER') return true;
  if (role !== 'MEMBER') return false;
  return Boolean(addedByUserId && currentUserId && addedByUserId === currentUserId);
}
