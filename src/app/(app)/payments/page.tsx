'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Layers,
  PiggyBank,
  Receipt,
  Repeat,
  Wallet,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { formatCurrency } from '@/lib/formatters';
import { formatCalendarDate, monthKeyOfCalendarDate, userTodayCalendarDateKey } from '@/lib/calendar-date';
import { compareMonthKeys } from '@/lib/month';
import { interpolate } from '@/lib/i18n/translator';
import {
  filterPaymentsByView,
  paymentsViewFromQuery,
  type PaymentsView,
  type UpcomingPayment,
} from '@/lib/upcoming-payments';
import { ItemRow, RowPrimaryAction } from '@/components/ui/item-row';
import { useSavings } from '@/components/savings/use-savings';
import { useDisposition, type DispositionChoice } from '@/components/savings/disposition-modal';

/*
 * Payments (Πληρωμές): every unsettled bill, subscription and pending one-off planned expense,
 * filtered by the upcoming-payments read model. Settling sends bills to the paid-bill endpoint and
 * one-off payments to "mark as spent", which keeps the savings-funded split on the server.
 *
 * The filter lives in `?view=`, so old Alerts/Recurring links land straight on it.
 */
export default function PaymentsPage() {
  return (
    <Suspense fallback={<div className="min-h-[60vh]" aria-hidden="true" />}>
      <PaymentsScreen />
    </Suspense>
  );
}

function PaymentsScreen() {
  const { walletData, isLoading, refreshWallet, showToast, currentUser } = useApp();
  const { t, dateLocale } = useTranslation();
  const searchParams = useSearchParams();
  const view: PaymentsView = paymentsViewFromQuery(searchParams.get('view'));

  const [settlingKey, setSettlingKey] = useState<string | null>(null);
  const { data: savings, staleData: staleSavings } = useSavings();
  const disposition = useDisposition((savings ?? staleSavings)?.buckets ?? []);

  if (isLoading && !walletData) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4">
        <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm font-medium text-zinc-500">{t.common.loading}</p>
      </div>
    );
  }

  if (!walletData) {
    return (
      <div className="max-w-xl mx-auto py-12 px-4 text-center">
        <div className="w-16 h-16 rounded-3xl bg-zinc-100 dark:bg-zinc-800 text-zinc-400 flex items-center justify-center mx-auto mb-4">
          <Wallet className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-black text-zinc-900 dark:text-white tracking-tight">
          {t.wallet.noWalletSelected}
        </h1>
        <p className="text-sm text-zinc-500 mt-2 mb-6">{t.wallet.noWalletDesc}</p>
        <Link
          href="/"
          className="min-h-11 inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-md transition-all cursor-pointer"
        >
          <Layers className="w-4 h-4" />
          <span>{t.alerts.goToOverview}</span>
        </Link>
      </div>
    );
  }

  const model = walletData.upcomingPayments;
  const currency = walletData.wallet?.currency || 'EUR';
  const isViewer = walletData.userRole === 'VIEWER';
  const items = filterPaymentsByView(model, view);

  const setSettled = async () => {
    await refreshWallet();
  };

  const settleInvoice = async (payment: UpcomingPayment) => {
    try {
      setSettlingKey(payment.key);
      // A bill paid after its month ended still belongs to its due month, as everywhere in the app.
      const isPastMonth =
        compareMonthKeys(monthKeyOfCalendarDate(payment.dueDate), userTodayCalendarDateKey().slice(0, 7)) < 0;
      const headers: Record<string, string> = {};
      if (currentUser?.id) headers['x-user-id'] = currentUser.id;
      const body = isPastMonth ? JSON.stringify({ paidDate: payment.dueDate }) : undefined;
      if (body) headers['Content-Type'] = 'application/json';

      const res = await fetch(`/api/invoices/${payment.id}/pay`, {
        method: 'POST',
        headers,
        credentials: 'include',
        ...(body ? { body } : {}),
      });

      if (res.ok) {
        showToast(t('payments.settleToast').replace('{title}', payment.title));
        await setSettled();
      } else if (res.status === 403) {
        showToast(t('payments.settleForbidden'));
      } else {
        showToast(t('payments.settleFailed'));
      }
    } catch (err) {
      console.error('Failed to settle payment:', err);
      showToast(t('payments.settleFailed'));
    } finally {
      setSettlingKey(null);
    }
  };

  const settlePlanned = async (payment: UpcomingPayment, choice?: DispositionChoice): Promise<void> => {
    try {
      setSettlingKey(payment.key);
      const isPastMonth =
        compareMonthKeys(monthKeyOfCalendarDate(payment.dueDate), userTodayCalendarDateKey().slice(0, 7)) < 0;
      const body: Record<string, unknown> = {};
      if (isPastMonth) body.date = payment.dueDate;
      if (choice) body.disposition = choice;

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser?.id) headers['x-user-id'] = currentUser.id;

      const res = await fetch(`/api/planned-expenses/${payment.id}/realize`, {
        method: 'POST',
        headers,
        credentials: 'include',
        body: JSON.stringify(body),
      });
      const json = await res.json().catch(() => ({}));

      if (res.ok) {
        showToast(t('payments.settleToast').replace('{title}', payment.title));
        await setSettled();
      } else if (res.status === 409 && json?.error === 'Disposition required') {
        // The linked goal no longer holds the money: ask where the rest goes, then retry.
        setSettlingKey(null);
        disposition.ask(json.bucketId, json.leftover, async (c) => {
          await settlePlanned(payment, c);
          return true;
        });
      } else if (res.status === 409) {
        showToast(t('payments.alreadySettled'));
        await setSettled();
      } else if (res.status === 403) {
        showToast(t('payments.settleForbidden'));
      } else {
        showToast(t('payments.settleFailed'));
      }
    } catch (err) {
      console.error('Failed to settle planned payment:', err);
      showToast(t('payments.settleFailed'));
    } finally {
      setSettlingKey(null);
    }
  };

  const handleSettle = (payment: UpcomingPayment) => {
    if (payment.source === 'PLANNED') return settlePlanned(payment);
    return settleInvoice(payment);
  };

  const counts: Record<PaymentsView, number> = {
    month: model.summary.monthCount,
    overdue: model.summary.badgeCount,
    repeating: model.summary.repeatingCount,
  };

  const filterLabels: Record<PaymentsView, string> = {
    month: t('payments.filterMonth'),
    overdue: t('payments.filterOverdue'),
    repeating: t('payments.filterRepeating'),
  };

  const sourceIcon = (payment: UpcomingPayment) =>
    payment.source === 'SUBSCRIPTION' ? Repeat : payment.source === 'PLANNED' ? CalendarClock : Receipt;

  return (
    <div className="space-y-6" data-testid="payments-page">
      {/* Header: what this screen is and how many payments each filter holds. */}
      <div className="p-5 sm:p-6 rounded-3xl border border-zinc-200/90 dark:border-zinc-800 bg-white/95 dark:bg-zinc-900/90 shadow-sm">
        <div className="flex items-center gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center border border-indigo-200/80 dark:border-indigo-800/60 shadow-xs shrink-0">
            <Receipt className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <h1 className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-white tracking-tight truncate">
              {t('payments.pageTitle')}
            </h1>
            <p className="text-xs text-zinc-500 mt-0.5">{t('payments.pageSubtitle')}</p>
          </div>
        </div>

        {/* Filters are links, so old URLs redirect straight into one and the back button works. */}
        <nav aria-label={t('payments.pageTitle')} className="mt-4 flex flex-wrap gap-2">
          {(Object.keys(filterLabels) as PaymentsView[]).map((key) => {
            const href = key === 'month' ? '/payments' : `/payments?view=${key}`;
            const isActive = key === view;
            return (
              <Link
                key={key}
                href={href}
                data-testid={`payments-filter-${key}`}
                aria-current={isActive ? 'page' : undefined}
                className={`min-h-11 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                  isActive
                    ? 'bg-indigo-600 border-indigo-600 text-white shadow-sm'
                    : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                }`}
              >
                <span>{filterLabels[key]}</span>
                <span
                  className={`text-chip font-black px-1.5 py-0.5 rounded-full ${
                    isActive ? 'bg-white/20 text-white' : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                  }`}
                >
                  {counts[key]}
                </span>
              </Link>
            );
          })}
        </nav>

        {view === 'repeating' && (
          <p
            className="mt-3 text-sm font-bold text-zinc-700 dark:text-zinc-200 tabular-nums"
            data-testid="payments-monthly-cost"
          >
            {t('payments.monthlyCost').replace(
              '{amount}',
              formatCurrency(model.summary.monthlyRepeatingCost, currency)
            )}
          </p>
        )}
      </div>

      {items.length === 0 ? (
        <div
          className="p-8 sm:p-12 rounded-3xl border border-emerald-200/80 dark:border-emerald-900/60 bg-gradient-to-b from-emerald-50/80 via-white to-white dark:from-emerald-950/20 dark:via-zinc-900/90 dark:to-zinc-900 shadow-sm text-center"
          data-testid="payments-empty"
        >
          <div className="w-16 h-16 rounded-3xl bg-emerald-100 dark:bg-emerald-900/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto mb-4 border border-emerald-200 dark:border-emerald-800/60">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <h2 className="text-xl font-black text-zinc-900 dark:text-white tracking-tight">
            {t('payments.emptyTitle')}
          </h2>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 max-w-md mx-auto mt-2 leading-relaxed">
            {t('payments.emptyBody')}
          </p>
        </div>
      ) : (
        <ul className="space-y-2.5" data-testid="payments-list">
          {items.map((payment) => {
            const Icon = sourceIcon(payment);
            const repeatLabel = payment.repeatInterval
              ? t(`bills.intervals.${payment.repeatInterval.toLowerCase()}`)
              : null;
            const typeLabel =
              payment.source === 'SUBSCRIPTION'
                ? t('payments.typeSubscription')
                : payment.source === 'PLANNED'
                  ? t('payments.typePlanned')
                  : t('payments.typeBill');

            return (
              <li key={payment.key} data-testid="payment-row" data-payment-key={payment.key}>
                <ItemRow
                  className="p-3 rounded-2xl bg-white dark:bg-zinc-900/90 border border-zinc-200/80 dark:border-zinc-800 hover:border-indigo-200 dark:hover:border-indigo-800/70 transition-colors"
                  leading={
                    <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/60 dark:border-indigo-800/60 flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </div>
                  }
                  title={payment.title}
                  titleText={payment.title}
                  amount={formatCurrency(payment.amount, currency)}
                  badges={
                    <>
                      <span className="text-chip font-semibold px-1.5 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700">
                        {typeLabel}
                      </span>
                      {repeatLabel && (
                        <span className="text-chip font-semibold px-1.5 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 border border-indigo-200/60 dark:border-indigo-800/60">
                          {repeatLabel}
                        </span>
                      )}
                      {payment.goal && (
                        <span className="inline-flex items-center gap-1 text-chip font-semibold px-1.5 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/60 dark:border-emerald-800/60">
                          <PiggyBank className="w-3 h-3" aria-hidden="true" />
                          {t('payments.goal').replace('{name}', payment.goal.name)}
                        </span>
                      )}
                      {payment.carriedOver && (
                        <span className="text-chip font-semibold px-1.5 py-0.5 rounded-md bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200/60 dark:border-amber-800/60">
                          {t('payments.carriedOver')}
                        </span>
                      )}
                    </>
                  }
                  meta={<span className="font-medium">{formatCalendarDate(payment.dueDate, 'MMM d, yyyy', dateLocale)}</span>}
                  status={
                    payment.overdue ? (
                      <span className="text-chip font-bold px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 border border-rose-200/60 dark:border-rose-900/60">
                        <AlertCircle className="w-3 h-3 inline -mt-0.5 mr-1" aria-hidden="true" />
                        {t('payments.overdue')}
                      </span>
                    ) : payment.dueSoon ? (
                      <span className="text-chip font-bold px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/80 text-amber-800 dark:text-amber-300 border border-amber-200/60 dark:border-amber-900/60">
                        <Clock className="w-3 h-3 inline -mt-0.5 mr-1" aria-hidden="true" />
                        {t('payments.dueSoon')}
                      </span>
                    ) : undefined
                  }
                  actions={
                    isViewer ? (
                      <span className="text-meta font-semibold text-zinc-400 dark:text-zinc-500">
                        {t('payments.viewerReason')}
                      </span>
                    ) : (
                      <RowPrimaryAction
                        icon={CheckCircle2}
                        disabled={settlingKey === payment.key}
                        onClick={() => handleSettle(payment)}
                        aria-label={interpolate(t('common.markPaidAria'), { title: payment.title })}
                      >
                        {settlingKey === payment.key ? t('common.processing') : t('common.markPaid')}
                      </RowPrimaryAction>
                    )
                  }
                />
                {payment.goal && (
                  <p className="px-3 pt-1 text-meta text-emerald-700/80 dark:text-emerald-300/80">
                    {t('payments.savingsHint')}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {disposition.element}
    </div>
  );
}
