'use client';

import React from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { useTranslation } from '@/context/LanguageContext';
import { formatCurrency } from '@/lib/formatters';
import { formatCalendarDate } from '@/lib/calendar-date';
import type { UpcomingPayment } from '@/lib/upcoming-payments';
import { PaymentIcon, paymentTypeKey } from './payment-row';
import { RfCodeActions } from '@/components/rf/rf-code-actions';

interface PaymentDetailSheetProps {
  payment: UpcomingPayment;
  currency: string;
  canSettle: boolean;
  settling: boolean;
  onSettle: () => void;
  onClose: () => void;
}

/*
 * A payment's detail: everything the compact row leaves out (category, reference number,
 * goal, how it repeats), with Εξόφληση pinned in the sheet footer within thumb reach.
 */
export function PaymentDetailSheet({ payment, currency, canSettle, settling, onSettle, onClose }: PaymentDetailSheetProps) {
  const { t, dateLocale } = useTranslation();

  const rows: Array<[string, React.ReactNode]> = [
    [t('payments.detailType'), t(paymentTypeKey(payment))],
    [t('payments.detailDue'), formatCalendarDate(payment.dueDate, 'EEEE d MMMM yyyy', dateLocale)],
  ];
  if (payment.repeatInterval) {
    rows.push([t('payments.detailRepeats'), t(`bills.intervals.${payment.repeatInterval.toLowerCase()}`)]);
  }
  if (payment.category) {
    rows.push([
      t('payments.detailCategory'),
      <span key="c" className="inline-flex items-center gap-1.5">
        <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: payment.category.color }} aria-hidden="true" />
        {payment.category.name}
      </span>,
    ]);
  }
  if (payment.goal) rows.push([t('payments.detailGoal'), payment.goal.name]);
  if (payment.rfCode) {
    rows.push([
      t('rfCode.label'),
      <RfCodeActions key="rf" rfCode={payment.rfCode} title={payment.title} />,
    ]);
  }
  if (payment.reference) {
    rows.push([t('payments.detailReference'), <span key="r" className="font-mono break-all select-all">{payment.reference}</span>]);
  }

  return (
    <Dialog
      onClose={onClose}
      dismissible={!settling}
      size="sm"
      icon={<PaymentIcon payment={payment} />}
      title={<span className="break-words">{payment.title}</span>}
      footer={
        canSettle ? (
          <button
            type="button"
            onClick={onSettle}
            disabled={settling}
            data-test="payment-detail-settle"
            className="min-h-12 w-full px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            {settling ? t('common.processing') : t('common.markPaid')}
          </button>
        ) : (
          <p className="text-xs text-zinc-500 dark:text-zinc-400 w-full text-center">{t('payments.viewerReason')}</p>
        )
      }
    >
      <p className="text-3xl font-black tracking-tight text-zinc-900 dark:text-white tabular-nums">
        {formatCurrency(payment.amount, currency)}
      </p>
      {(payment.overdue || payment.carriedOver) && (
        <p className={`mt-1 text-sm font-semibold ${payment.overdue ? 'text-rose-600 dark:text-rose-400' : 'text-amber-700 dark:text-amber-400'}`}>
          {payment.overdue ? t('payments.overdue') : t('payments.carriedOver')}
        </p>
      )}
      <dl className="mt-4 divide-y divide-zinc-100 dark:divide-zinc-800 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="text-zinc-500 dark:text-zinc-400 shrink-0">{label}</dt>
            <dd className="font-semibold text-zinc-900 dark:text-zinc-100 text-right min-w-0">{value}</dd>
          </div>
        ))}
      </dl>
      {payment.goal && canSettle && (
        <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">{t('payments.savingsHint')}</p>
      )}
    </Dialog>
  );
}
