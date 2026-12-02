'use client';

import React from 'react';
import { CalendarClock, CheckCircle2, ChevronRight, Receipt, Repeat } from 'lucide-react';
import { clsx } from 'clsx';
import { ItemRow, RowPrimaryAction } from '@/components/ui/item-row';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { formatCurrency } from '@/lib/formatters';
import { addDaysToCalendarDateKey, formatCalendarDate } from '@/lib/calendar-date';
import { interpolate } from '@/lib/i18n/translator';
import type { UpcomingPayment } from '@/lib/upcoming-payments';
import { RfCodeCopyButton, RfQrButton } from '@/components/rf/rf-code-actions';
import { OpenBankButton } from '@/components/rf/open-bank-action';

export const paymentTypeKey = (payment: UpcomingPayment) =>
  payment.source === 'SUBSCRIPTION'
    ? 'payments.typeSubscription'
    : payment.source === 'PLANNED'
      ? 'payments.typePlanned'
      : 'payments.typeBill';

/** Source icon tile; overdue rows tint it rose instead of shouting with a banner. */
export function PaymentIcon({ payment }: { payment: UpcomingPayment }) {
  const Icon = payment.source === 'SUBSCRIPTION' ? Repeat : payment.source === 'PLANNED' ? CalendarClock : Receipt;
  return (
    <span
      className={clsx(
        'size-9 rounded-xl flex items-center justify-center shrink-0 border',
        payment.overdue
          ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 border-rose-200/70 dark:border-rose-900/60'
          : 'bg-zinc-50 dark:bg-zinc-800/70 text-zinc-500 dark:text-zinc-400 border-zinc-200/80 dark:border-zinc-700/70'
      )}
    >
      <Icon className="w-4 h-4" aria-hidden="true" />
    </span>
  );
}

interface PaymentRowProps {
  payment: UpcomingPayment;
  today: string;
  currency: string;
  canSettle: boolean;
  settling: boolean;
  onSettle: () => void;
  onOpen: () => void;
}

/*
 * One compact payment row on the shared ItemRow: title + amount on the first line, the due day
 * (Σήμερα / Αύριο / date) with its quiet status underneath, Εξόφληση on the right (its own
 * full-width footer line on phones). RF payments also carry copy + QR buttons in the status
 * slot, so the amount column stays aligned and those buttons never crowd out Εξόφληση.
 * Tapping the title opens the detail sheet.
 */
export function PaymentRow({ payment, today, currency, canSettle, settling, onSettle, onOpen }: PaymentRowProps) {
  const { t, dateLocale } = useTranslation();
  const { isOffline } = useApp();

  const dueLabel =
    payment.dueDate === today
      ? t('payments.dueToday')
      : payment.dueDate === addDaysToCalendarDateKey(today, 1)
        ? t('payments.dueTomorrow')
        : formatCalendarDate(payment.dueDate, 'd MMM', dateLocale);

  return (
    <ItemRow
      inlineActions={!payment.rfCode}
      className="px-3 py-2.5 sm:px-4"
      title={
        <button
          type="button"
          onClick={onOpen}
          data-test="payment-row-open"
          className="text-left cursor-pointer hover:underline underline-offset-2 decoration-zinc-300 break-words max-w-full after:absolute after:inset-x-0 after:-inset-y-3 relative focus-visible:outline-2 focus-visible:outline-indigo-500 rounded"
        >
          {payment.title}
          {'\u00a0'}<ChevronRight className="inline-block w-4 h-4 align-[-0.125em] ml-0.5 text-zinc-500 dark:text-zinc-400 shrink-0" aria-hidden="true" />
        </button>
      }
      titleText={payment.title}
      amount={formatCurrency(payment.amount, currency)}
      badges={
        <>
          <span
            className={clsx(
              'font-semibold',
              payment.overdue
                ? 'text-rose-600 dark:text-rose-400'
                : payment.dueSoon
                  ? 'text-zinc-700 dark:text-zinc-200'
                  : undefined
            )}
          >
            {payment.overdue ? interpolate(t('payments.overdueSince'), { date: dueLabel }) : dueLabel}
          </span>
          {payment.repeatInterval && (
            <span className="inline-flex items-center gap-1">
              <Repeat className="w-3 h-3" aria-hidden="true" />
              {t(`bills.intervals.${payment.repeatInterval.toLowerCase()}`)}
            </span>
          )}
          {payment.carriedOver && (
            <span className="px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-semibold">
              {t('payments.carriedOver')}
            </span>
          )}
        </>
      }
      status={
        payment.rfCode ? (
          <div className="inline-flex items-center gap-1.5">
            <OpenBankButton
              payment={{
                key: payment.key,
                title: payment.title,
                amount: payment.amount,
                rfCode: payment.rfCode,
                currency,
              }}
              variant="compact"
              className="relative z-1"
            />
            <RfCodeCopyButton rfCode={payment.rfCode} compact className="relative z-1" />
            <RfQrButton rfCode={payment.rfCode} title={payment.title} compact className="relative z-1" />
          </div>
        ) : undefined
      }
      actions={
        canSettle ? (
          <RowPrimaryAction
            icon={CheckCircle2}
            disabled={settling} aria-disabled={isOffline || undefined}
            onClick={onSettle}
            title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
            data-test="payment-settle"
            aria-label={interpolate(t('common.markPaidAria'), { title: payment.title })}
          >
            {settling ? t('common.processing') : t('common.markPaid')}
          </RowPrimaryAction>
        ) : undefined
      }
    />
  );
}
