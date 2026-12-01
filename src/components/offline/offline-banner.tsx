'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { clsx } from 'clsx';
import { Loader2, RefreshCw, WifiOff } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { formatSnapshotTimestamp } from '@/lib/offline-snapshot';

/*
 * The read-only offline banner: shown above the page content whenever the app is showing cached
 * figures. It explains why nothing can be edited, when the snapshot was saved, and offers one
 * retry. The empty state (no snapshot at all) replaces the page instead, so this never stacks.
 */
export function OfflineBanner() {
  const { isOffline, isOfflineNoSnapshot, snapshotUpdatedAt, isRetryingConnection, retryConnection } = useApp();
  const { t, language } = useTranslation();
  const pathname = usePathname();

  if (!isOffline || isOfflineNoSnapshot) return null;

  const updatedAt = snapshotUpdatedAt ? formatSnapshotTimestamp(snapshotUpdatedAt, language) : '';
  const hint = updatedAt
    ? `${interpolate(t('offline.bannerUpdatedAt'), { time: updatedAt })} · ${t('offline.bannerReadOnlyHint')}`
    : t('offline.bannerReadOnlyHint');

  const narrowColumn = /^\/(payments|profile|wallet|savings)(\/|$)/.test(pathname ?? '');

  return (
    <div
      role="status"
      data-test="offline-banner"
      className="border-b border-amber-200/80 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/80 px-4 sm:px-6 lg:px-8 py-2"
    >
      <div className="max-w-7xl w-full mx-auto">
        <div className={clsx('flex items-center justify-between gap-2', narrowColumn && 'max-w-3xl')}>
          <div className="flex items-center gap-2 min-w-0">
            <span className="shrink-0 size-7 rounded-lg bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300 flex items-center justify-center">
              <WifiOff className="w-4 h-4" aria-hidden="true" />
            </span>
            <p className="text-sm font-bold text-amber-900 dark:text-amber-100 whitespace-nowrap">{t('offline.bannerTitle')}</p>
          </div>

          <button
            type="button"
            data-test="offline-retry-btn"
            onClick={() => void retryConnection()}
            disabled={isRetryingConnection}
            className="shrink-0 whitespace-nowrap min-h-11 inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-white dark:bg-zinc-900 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isRetryingConnection ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{isRetryingConnection ? t('offline.retrying') : t('offline.retry')}</span>
          </button>
        </div>
        <p className={clsx('-mt-1.5 pr-1 text-xs text-amber-800/90 dark:text-amber-300/90 text-pretty', narrowColumn && 'max-w-3xl')}>{hint}</p>
      </div>
    </div>
  );
}
