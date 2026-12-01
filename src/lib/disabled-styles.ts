/*
 * Unmistakable muted look for a disabled or offline-blocked action button, in light and dark mode.
 * `disabled:` covers in-flight (HTML disabled) buttons, `aria-disabled:` covers offline-blocked
 * ones that stay tappable so the tap can explain why nothing happens.
 */
export const DISABLED_MUTED =
  'disabled:opacity-100 disabled:bg-zinc-200 disabled:text-zinc-500 disabled:border disabled:border-zinc-300/80 disabled:shadow-none disabled:hover:bg-zinc-200 disabled:cursor-not-allowed dark:disabled:bg-zinc-800 dark:disabled:text-zinc-500 dark:disabled:border-zinc-700/80 dark:disabled:hover:bg-zinc-800 aria-disabled:opacity-100 aria-disabled:bg-zinc-200 aria-disabled:text-zinc-500 aria-disabled:border aria-disabled:border-zinc-300/80 aria-disabled:shadow-none aria-disabled:hover:bg-zinc-200 aria-disabled:cursor-not-allowed dark:aria-disabled:bg-zinc-800 dark:aria-disabled:text-zinc-500 dark:aria-disabled:border-zinc-700/80 dark:aria-disabled:hover:bg-zinc-800';
