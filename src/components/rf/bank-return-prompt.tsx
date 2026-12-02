'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Landmark } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { DISABLED_MUTED } from '@/lib/disabled-styles';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { formatCurrency } from '@/lib/formatters';
import {
  clearBankReturnIntent,
  findMatchingReturnPayment,
  readBankReturnIntent,
  type BankReturnIntent,
} from '@/lib/greek-banks';
import { registerAppStateChangeHandler } from '@/lib/native-bridge';
import type { UpcomingPayment } from '@/lib/upcoming-payments';
import { useSettlePayment } from '@/components/payments/use-settle-payment';

/**
 * After the household returns from a banking app, ask whether the bill was paid.
 *
 * It never settles automatically: the primary Εξόφληση button is an explicit confirmation, and
 * "Όχι ακόμα" clears the stored intent. The prompt is skipped for viewers, when the bill is no
 * longer unsettled and when the 30-minute return window has passed.
 */
export function BankReturnPrompt() {
  const { walletData, currentUser, isOffline } = useApp();
  const { t } = useTranslation();
  const { settle, settlingKey, element } = useSettlePayment();
  const [intent, setIntent] = useState<BankReturnIntent | null>(null);
  const [payment, setPayment] = useState<UpcomingPayment | null>(null);

  const checkReturnIntent = useCallback(() => {
    if (!walletData || !currentUser) return;
    if (walletData.userRole === 'VIEWER') {
      clearBankReturnIntent();
      return;
    }

    const stored = readBankReturnIntent();
    if (!stored) return;
    const match = findMatchingReturnPayment(stored, walletData.upcomingPayments.items);
    if (!match) {
      // The bill was settled elsewhere, or fell out of the upcoming list: the prompt is stale.
      clearBankReturnIntent();
      return;
    }
    setIntent(stored);
    setPayment(match);
  }, [walletData, currentUser]);

  // Cold load / wallet refresh: read any intent that survived the trip to the bank. The check is
  // scheduled after the effect turn so it never cascades a render from inside the effect body.
  useEffect(() => {
    const timer = setTimeout(() => checkReturnIntent(), 0);
    return () => clearTimeout(timer);
  }, [checkReturnIntent]);

  // Returning from the banking app: native app-state, or the browser tab regaining focus.
  useEffect(() => {
    const unsubscribe = registerAppStateChangeHandler((isActive) => {
      if (isActive) checkReturnIntent();
    });
    const onFocus = () => checkReturnIntent();
    if (typeof window !== 'undefined') window.addEventListener('focus', onFocus);
    return () => {
      unsubscribe();
      if (typeof window !== 'undefined') window.removeEventListener('focus', onFocus);
    };
  }, [checkReturnIntent]);

  const close = () => {
    setPayment(null);
    setIntent(null);
  };

  const handleDismiss = () => {
    clearBankReturnIntent();
    close();
  };

  const handleSettle = async () => {
    if (!payment) return;
    const target = payment;
    /* The intent is cleared only once the server confirmed: offline, a failure or a pending
       savings-disposition choice must not silently lose the return prompt. */
    await settle(target, {
      onSettled: () => {
        clearBankReturnIntent();
        close();
      },
    });
  };

  const settling = Boolean(payment) && settlingKey === payment?.key;

  if (!payment || !intent) return <>{element}</>;

  return (
    <>
      {element}
      <Dialog
        onClose={handleDismiss}
        dismissible={!settling}
        stacked
        size="sm"
        title={t('bankReturn.title')}
        description={interpolate(t('bankReturn.prompt'), { title: payment.title })}
        icon={
          <div className="w-10 h-10 rounded-xl flex items-center justify-center border bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/50">
            <Landmark className="w-5 h-5" aria-hidden="true" />
          </div>
        }
        footer={
          <>
            <button
              type="button"
              data-test="bank-return-dismiss"
              onClick={handleDismiss}
              disabled={settling}
              className="min-h-11 rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-sm font-bold transition-colors cursor-pointer disabled:opacity-60"
            >
              {t('bankReturn.notYet')}
            </button>
            <button
              type="button"
              data-test="bank-return-mark-paid"
              onClick={() => void handleSettle()}
              disabled={settling}
              aria-disabled={isOffline || undefined}
              title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
              className={`min-h-11 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${DISABLED_MUTED}`}
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              {settling ? t('common.processing') : t('common.markPaid')}
            </button>
          </>
        }
      >
        <div data-test="bank-return-prompt" className="space-y-3">
          <p className="text-3xl font-black tracking-tight text-zinc-900 dark:text-white tabular-nums">
            {formatCurrency(payment.amount, intent.currency)}
          </p>
          <dl className="divide-y divide-zinc-100 dark:divide-zinc-800 text-sm">
            <div className="flex items-baseline justify-between gap-4 py-2">
              <dt className="text-zinc-500 dark:text-zinc-400 shrink-0">{t('bankReturn.bankLabel')}</dt>
              <dd className="font-semibold text-zinc-900 dark:text-zinc-100 text-right min-w-0 break-words">
                {intent.bankName ?? intent.bankId ?? t('common.none')}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4 py-2">
              <dt className="text-zinc-500 dark:text-zinc-400 shrink-0">{t('bankReturn.amountLabel')}</dt>
              <dd className="font-semibold text-zinc-900 dark:text-zinc-100 text-right tabular-nums">
                {formatCurrency(intent.amount, intent.currency)}
              </dd>
            </div>
          </dl>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">{t('bankReturn.description')}</p>
        </div>
      </Dialog>
    </>
  );
}
