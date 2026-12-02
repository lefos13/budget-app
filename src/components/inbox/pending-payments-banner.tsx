'use client';

import { Inbox, ShieldCheck } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { usePaymentInbox } from '@/context/PaymentInboxContext';

/**
 * A quiet strip that tells the household payments were detected on the device. It never pushes the
 * Month hero figures down because it sits right below them, and it disappears the moment the queue
 * is emptied.
 */
export function PendingPaymentsBanner() {
  const { currentUser } = useApp();
  const { t } = useTranslation();
  const { pendingCount, openInbox } = usePaymentInbox();

  if (!currentUser || pendingCount === 0) return null;

  return (
    <div
      data-test="pending-payments-banner"
      className="flex flex-col gap-3 rounded-2xl border border-indigo-200/80 dark:border-indigo-800/60 bg-gradient-to-r from-indigo-50 via-sky-50 to-indigo-50 dark:from-indigo-950/40 dark:via-sky-950/30 dark:to-indigo-950/40 p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-indigo-200/80 bg-white/80 text-indigo-600 dark:border-indigo-800/60 dark:bg-indigo-950/60 dark:text-indigo-400">
          <Inbox className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-black text-indigo-950 dark:text-indigo-100">
              {t('paymentInbox.bannerTitle')}
            </p>
            <span
              data-test="pending-payments-count"
              className="inline-flex min-w-6 items-center justify-center rounded-full bg-indigo-600 px-1.5 py-0.5 text-chip font-bold tabular-nums text-white"
            >
              {pendingCount}
            </span>
          </div>
          <p className="mt-0.5 text-xs font-medium text-indigo-900/80 dark:text-indigo-200/80 break-words">
            {interpolate(
              t(
                pendingCount === 1
                  ? 'paymentInbox.bannerSubtitleOne'
                  : 'paymentInbox.bannerSubtitleMany'
              ),
              { count: pendingCount }
            )}
          </p>
        </div>
      </div>

      <button
        type="button"
        data-test="pending-inbox-open"
        onClick={openInbox}
        className="min-h-11 w-full shrink-0 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white shadow-md shadow-indigo-600/20 transition-all hover:bg-indigo-700 hover:scale-[1.02] active:scale-[0.98] cursor-pointer sm:w-auto inline-flex items-center justify-center gap-1.5"
      >
        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        <span>{t('paymentInbox.review')}</span>
      </button>
    </div>
  );
}
