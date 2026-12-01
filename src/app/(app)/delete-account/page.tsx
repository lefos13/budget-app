'use client';

import React from 'react';
import Link from 'next/link';
import { ArrowRight, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { authHref } from '@/lib/navigation';
import { AccountDeletionCard } from '@/components/account/account-deletion-card';

/**
 * Public web account-deletion entry (Play Store requirement, ticket #19). A signed-out visitor is
 * told to sign in first and sent back here afterwards; a signed-in user gets the same confirmed,
 * password-verified form as Profile.
 */
export default function DeleteAccountPage() {
  const { currentUser, isAuthLoading } = useApp();
  const { t } = useTranslation();

  return (
    <div className="max-w-3xl mx-auto space-y-6 py-6 px-4 sm:px-6" data-test="delete-account-page">
      <header className="space-y-3">
        <div className="flex items-start gap-3">
          <div className="size-11 sm:size-12 shrink-0 rounded-2xl bg-gradient-to-tr from-rose-600 to-orange-400 flex items-center justify-center text-white shadow-md shadow-rose-500/20">
            <ShieldAlert className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-zinc-900 dark:text-white break-words">
              {t('deleteAccount.title')}
            </h1>
            <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
              {t('deleteAccount.subtitle')}
            </p>
          </div>
        </div>
      </header>

      {isAuthLoading && !currentUser ? (
        <div className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800/80 rounded-3xl p-6 flex items-center justify-center">
          <div className="w-6 h-6 border-[3px] border-indigo-600 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : currentUser ? (
        <AccountDeletionCard id="delete-account-form" />
      ) : (
        <section
          aria-labelledby="delete-account-signed-out"
          className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800/80 rounded-3xl p-5 sm:p-8 shadow-sm space-y-5"
        >
          <div className="flex items-start gap-3">
            <div className="size-10 shrink-0 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-200/80 dark:border-indigo-900/60">
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="delete-account-signed-out"
                className="text-base font-bold text-zinc-900 dark:text-white break-words"
              >
                {t('deleteAccount.signedOutTitle')}
              </h2>
              <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
                {t('deleteAccount.signedOutBody')}
              </p>
            </div>
          </div>

          <Link
            href={authHref('login', '/delete-account')}
            className="inline-flex items-center justify-center gap-2 w-full sm:w-auto min-h-11 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-md shadow-indigo-600/20 transition-colors"
            data-test="delete-account-sign-in"
          >
            <span>{t('deleteAccount.signInToDelete')}</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </Link>
        </section>
      )}

      <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
        {t('deleteAccount.sectionBody')}
      </p>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pb-4">
        <Link
          href="/privacy"
          className="inline-flex items-center min-h-11 text-xs sm:text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline break-words"
        >
          {t('deleteAccount.privacyLink')}
        </Link>
        <Link
          href="/"
          className="inline-flex items-center min-h-11 text-xs sm:text-sm font-semibold text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 break-words"
        >
          {t('legal.backToApp')}
        </Link>
      </div>
    </div>
  );
}
