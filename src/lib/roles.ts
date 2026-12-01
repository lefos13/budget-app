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
