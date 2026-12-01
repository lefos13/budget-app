'use client';

import React from 'react';
import { Loader2, RefreshCw, Wallet, WifiOff } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';

/*
 * Cold launch with no network and no cached budget: there is nothing to show read-only yet.
 * One card, one honest explanation and one retry — never the marketing landing after auth has
 * resolved, and never a redirect to sign in while the device is offline.
 */
export function OfflineEmptyState() {
  const { isRetryingConnection, retryConnection } = useApp();
  const { t } = useTranslation();

  return (
    <section
      role="status"
      data-test="offline-empty-state"
      className="w-full max-w-md rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-sm p-6 sm:p-8 text-center"
    >
      <div className="relative mx-auto mb-5 w-16 h-16">
        <div className="absolute inset-0 rounded-3xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-200/80 dark:border-indigo-800/60">
          <Wallet className="w-7 h-7" aria-hidden="true" />
        </div>
        <span className="absolute -right-1.5 -bottom-1.5 size-8 rounded-full bg-amber-100 dark:bg-amber-900/70 text-amber-700 dark:text-amber-300 border-2 border-white dark:border-zinc-900 flex items-center justify-center shadow-sm">
          <WifiOff className="w-4 h-4" aria-hidden="true" />
        </span>
      </div>

      <h1 className="text-lg sm:text-xl font-black tracking-tight text-zinc-900 dark:text-white text-balance">
        {t('offline.emptyTitle')}
      </h1>
      <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400 text-pretty">{t('offline.emptySubtitle')}</p>

      <button
        type="button"
        data-test="offline-empty-retry-btn"
        onClick={() => void retryConnection()}
        disabled={isRetryingConnection}
        className="mt-5 w-full min-h-11 inline-flex items-center justify-center gap-2 px-5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold shadow-md shadow-indigo-600/20 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
      >
        {isRetryingConnection ? (
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
        ) : (
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
        )}
        <span>{isRetryingConnection ? t('offline.retrying') : t('offline.emptyRetry')}</span>
      </button>
    </section>
  );
}
