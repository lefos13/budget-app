'use client';

import React from 'react';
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

  if (!isOffline || isOfflineNoSnapshot) return null;

  const updatedAt = snapshotUpdatedAt ? formatSnapshotTimestamp(snapshotUpdatedAt, language) : '';
  const hint = updatedAt
    ? `${interpolate(t('offline.bannerUpdatedAt'), { time: updatedAt })} · ${t('offline.bannerReadOnlyHint')}`
    : t('offline.bannerReadOnlyHint');

  return (
    <div
      role="status"
      data-test="offline-banner"
      className="border-b border-amber-200/80 dark:border-amber-900/50 bg-amber-50/90 dark:bg-amber-950/30 px-4 sm:px-6 lg:px-8 py-2.5"
    >
      <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <span className="mt-0.5 shrink-0 size-8 rounded-xl bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300 flex items-center justify-center">
            <WifiOff className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-amber-900 dark:text-amber-100">{t('offline.bannerTitle')}</p>
            <p className="mt-0.5 text-xs text-amber-800/90 dark:text-amber-300/90 text-pretty break-words">{hint}</p>
          </div>
        </div>

        <button
          type="button"
          data-test="offline-retry-btn"
          onClick={() => void retryConnection()}
          disabled={isRetryingConnection}
          className="self-start sm:self-auto shrink-0 min-h-11 inline-flex items-center justify-center gap-1.5 px-3.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-white/80 dark:bg-zinc-900/60 text-xs font-bold text-amber-800 dark:text-amber-200 hover:bg-white dark:hover:bg-zinc-900 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {isRetryingConnection ? (
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
          )}
          <span>{isRetryingConnection ? t('offline.retrying') : t('offline.retry')}</span>
        </button>
      </div>
    </div>
  );
}
