'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ChevronRight } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { PaymentRow } from '@/components/payments/payment-row';
import { PaymentDetailSheet } from '@/components/payments/payment-detail-sheet';
import { useSettlePayment } from '@/components/payments/use-settle-payment';

const MAX_ROWS = 5;

/*
 * "Να πληρωθούν σύντομα": overdue plus the next 7 days, straight from the upcoming-payments read
 * model (never recomputed here), at most five rows, each with Εξόφληση. The rest live on Payments.
 */
export function DueSoonCard() {
  const { walletData, isOffline } = useApp();
  const { t } = useTranslation();
  const { settlingKey, settle, element } = useSettlePayment();
  const [openKey, setOpenKey] = useState<string | null>(null);

  if (!walletData) return null;
  const model = walletData.upcomingPayments;
  const items = model.overdueItems;
  const shown = items.slice(0, MAX_ROWS);
  const currency = walletData.wallet.currency;
  // Offline is read-only: keep the rows, the detail sheet, RF copy and QR fully interactive.
  const canSettle = walletData.userRole !== 'VIEWER' && !isOffline;
  const openPayment = items.find((p) => p.key === openKey) ?? null;

  return (
    <section
      data-test="month-due-soon"
      className="rounded-3xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-sm overflow-hidden"
    >
      <div className="flex items-center justify-between gap-2 px-4 sm:px-5 pt-2 pb-1 min-h-12">
        <h2 className="min-w-0 text-base font-extrabold text-zinc-900 dark:text-white">{t('monthScreen.dueSoonTitle')}</h2>
        <Link
            href="/payments?view=overdue"
            className="min-h-11 sm:min-h-9 px-2 inline-flex items-center gap-0.5 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
          >
            {t('monthScreen.allPayments')}
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
      </div>

      {shown.length === 0 ? (
        <p className="px-4 sm:px-5 pb-4 flex items-center gap-2 text-sm font-semibold text-zinc-600 dark:text-zinc-300">
          <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" aria-hidden="true" />
          {t('monthScreen.dueSoonEmpty')}
        </p>
      ) : (
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800 border-t border-zinc-100 dark:border-zinc-800">
          {shown.map((payment) => (
            <li key={payment.key} data-test="month-due-row" data-payment-key={payment.key}>
              <PaymentRow
                payment={payment}
                today={model.today}
                currency={currency}
                canSettle={canSettle}
                settling={settlingKey === payment.key}
                onSettle={() => settle(payment)}
                onOpen={() => setOpenKey(payment.key)}
              />
            </li>
          ))}
        </ul>
      )}

      {items.length > MAX_ROWS && (
        <Link
          href="/payments?view=overdue"
          className="min-h-11 flex items-center justify-center border-t border-zinc-100 dark:border-zinc-800 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
        >
          {interpolate(t('monthScreen.morePayments'), { count: items.length - MAX_ROWS })}
        </Link>
      )}

      {openPayment && (
        <PaymentDetailSheet
          payment={openPayment}
          currency={currency}
          canSettle={canSettle}
          settling={settlingKey === openPayment.key}
          onSettle={async () => {
            await settle(openPayment);
            setOpenKey(null);
          }}
          onClose={() => setOpenKey(null)}
        />
      )}
      {element}
    </section>
  );
}
