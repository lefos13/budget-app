'use client';

import React from 'react';
import Link from 'next/link';
import { useTranslation } from '@/context/LanguageContext';

/**
 * The Privacy Policy + account-deletion links every auth screen carries (Play Store requires the
 * policy to be reachable before signing in, and deletion to be reachable without the app).
 */
export function LegalFooterLinks({ className = '' }: { className?: string }) {
  const { t } = useTranslation();

  return (
    <nav
      aria-label={t('legal.navLabel')}
      className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-0 text-xs ${className}`}
    >
      <Link
        href="/privacy"
        className="relative inline-flex items-center py-2 leading-4 font-semibold text-indigo-600 dark:text-indigo-400 hover:underline break-words after:content-[''] after:absolute after:inset-x-0 after:-inset-y-1.5"
      >
        {t('legal.privacyLink')}
      </Link>
      <Link
        href="/delete-account"
        className="relative inline-flex items-center py-2 leading-4 font-semibold text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 break-words after:content-[''] after:absolute after:inset-x-0 after:-inset-y-1.5"
      >
        {t('legal.deleteAccountLink')}
      </Link>
    </nav>
  );
}
