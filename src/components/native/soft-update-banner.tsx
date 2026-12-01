'use client';

import { ArrowUpCircle } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { useIsNativeShell } from '@/lib/native-bridge';
import { useAppUpdate } from '@/components/native/app-update-gate';

/**
 * Dismissible SOFT update nudge (issue #24).
 *
 * Only appears inside the native shell, above the page content, and disappears for the
 * current `latestVersionCode` once dismissed. When a flexible update has downloaded the
 * banner comes back with a Restart action even if it was dismissed before.
 */
export function SoftUpdateBanner() {
  const {
    evaluation,
    isSoftDismissed,
    isFlexibleReady,
    isStartingUpdate,
    storeFallbackNotice,
    dismissSoftUpdate,
    startFlexibleUpdate,
    restartForFlexibleUpdate,
  } = useAppUpdate();
  const { t, language } = useTranslation();
  const isNative = useIsNativeShell();
  const { isOffline } = useApp();

  if (isOffline || !isNative || evaluation.status !== 'SOFT') return null;
  if (isSoftDismissed && !isFlexibleReady) return null;

  const serverMessage = language === 'el' ? evaluation.messageEl : evaluation.messageEn;
  const message = isFlexibleReady
    ? t('appUpdate.flexibleReadyMessage')
    : serverMessage || t('appUpdate.softSubtitle');

  return (
    <div
      data-test="soft-update-banner"
      role="status"
      className="w-full border-b border-indigo-200/70 bg-indigo-50 text-indigo-950 dark:border-indigo-900/60 dark:bg-indigo-950/60 dark:text-indigo-50"
    >
      <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="flex items-start gap-3 min-w-0 flex-1">
          <span className="shrink-0 mt-0.5 w-9 h-9 rounded-full bg-white/70 dark:bg-indigo-900/70 flex items-center justify-center text-indigo-600 dark:text-indigo-300">
            <ArrowUpCircle className="w-5 h-5" aria-hidden="true" />
          </span>
          <div className="min-w-0 text-sm">
            <p className="font-semibold break-words">{t('appUpdate.softTitle')}</p>
            <p className="text-indigo-800/90 dark:text-indigo-200/90 break-words leading-5">
              {message}
            </p>
            {storeFallbackNotice && (
              <p className="mt-1 text-xs text-indigo-700/80 dark:text-indigo-300/80 break-words">
                {t('appUpdate.storeFallbackNotice')}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto sm:shrink-0">
          <button
            type="button"
            data-test="soft-update-cta"
            onClick={() =>
              void (isFlexibleReady ? restartForFlexibleUpdate() : startFlexibleUpdate())
            }
            disabled={isStartingUpdate}
            className="flex-1 sm:flex-none min-h-11 inline-flex cursor-pointer items-center justify-center rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70 dark:focus-visible:ring-offset-indigo-950"
          >
            {isStartingUpdate
              ? t('appUpdate.updating')
              : isFlexibleReady
              ? t('appUpdate.flexibleRestartAction')
              : t('appUpdate.softAction')}
          </button>
          <button
            type="button"
            data-test="soft-update-dismiss"
            onClick={dismissSoftUpdate}
            className="flex-1 sm:flex-none min-h-11 inline-flex items-center justify-center rounded-lg cursor-pointer border border-zinc-300 bg-white px-4 py-2.5 text-sm font-semibold text-indigo-900 transition hover:bg-indigo-50/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:border-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-100 dark:hover:bg-indigo-900/80 dark:focus-visible:ring-offset-indigo-950"
          >
            {t('appUpdate.softDismiss')}
          </button>
        </div>
      </div>
    </div>
  );
}
