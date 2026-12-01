'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Layers, Plus, Wallet } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { formatCurrency } from '@/lib/formatters';
import { monthKeyOfCalendarDate, userTodayCalendarDateKey } from '@/lib/calendar-date';
import { compareMonthKeys } from '@/lib/month';
import { interpolate } from '@/lib/i18n/translator';
import {
  PAYMENTS_VIEWS,
  filterPaymentsByView,
  paymentsViewFromQuery,
  type PaymentsView,
  type UpcomingPayment,
} from '@/lib/upcoming-payments';
import { PaymentRow } from '@/components/payments/payment-row';
import { PaymentDetailSheet } from '@/components/payments/payment-detail-sheet';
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
  const { walletData, isLoading, refreshWallet, showToast, currentUser, openAddInvoice } = useApp();
  const { t } = useTranslation();
  const searchParams = useSearchParams();
  const view: PaymentsView = paymentsViewFromQuery(searchParams.get('view'));

  const [settlingKey, setSettlingKey] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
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
          <span>{t('payments.goToMonth')}</span>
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
    overdue: t('payments.filterUrgent'),
    repeating: t('payments.filterRepeating'),
  };

  /* One sentence under the title that answers "how much" for the active filter. */
  const summaryLine =
    view === 'repeating'
      ? interpolate(t('payments.monthlyCost'), { amount: formatCurrency(model.summary.monthlyRepeatingCost, currency) })
      : view === 'overdue'
        ? interpolate(t('payments.summaryUrgent'), {
            amount: formatCurrency(items.reduce((sum, p) => sum + p.amount, 0), currency),
          })
        : interpolate(t('payments.summaryMonth'), { amount: formatCurrency(model.summary.monthTotal, currency) });

  const empty = {
    month: { text: t('payments.emptyMonth'), action: t('payments.emptyMonthAction') },
    overdue: { text: t('payments.emptyUrgent'), action: t('payments.emptyUrgentAction') },
    repeating: { text: t('payments.emptyRepeating'), action: t('payments.emptyRepeatingAction') },
  }[view];

  const emptyActionClass =
    'min-h-11 inline-flex items-center justify-center gap-1.5 px-4 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-sm font-bold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer';

  const openPayment = items.find((p) => p.key === openKey) ?? null;

  return (
    <div className="max-w-3xl space-y-4" data-test="payments-page">
      <header className="space-y-3">
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-black text-zinc-900 dark:text-white tracking-tight">
              {t('payments.pageTitle')}
            </h1>
            <p
              className="text-sm text-zinc-600 dark:text-zinc-300 mt-0.5 tabular-nums"
              data-test={view === 'repeating' ? 'payments-monthly-cost' : 'payments-summary'}
            >
              {summaryLine}
            </p>
          </div>
          {!isViewer && (
            <button
              type="button"
              onClick={() => openAddInvoice(undefined, view === 'repeating' ? 'SUBSCRIPTION' : undefined)}
              className="min-h-11 shrink-0 inline-flex items-center gap-1.5 px-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-bold shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{t('payments.add')}</span>
            </button>
          )}
        </div>

        {/* Filters are links, so old Alerts/Recurring URLs land on one and the back button works. */}
        <nav
          aria-label={t('payments.filtersLabel')}
          className="-mx-4 px-4 sm:mx-0 sm:px-0 flex flex-nowrap gap-1.5 sm:gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {PAYMENTS_VIEWS.map((key) => {
            const isActive = key === view;
            return (
              <Link
                key={key}
                href={key === 'month' ? '/payments' : `/payments?view=${key}`}
                data-test={`payments-filter-${key}`}
                aria-current={isActive ? 'page' : undefined}
                className={`min-h-11 shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 pl-3 pr-2 sm:gap-2 sm:pl-3.5 sm:pr-2.5 rounded-full border text-sm font-semibold transition-colors cursor-pointer ${
                  isActive
                    ? 'bg-zinc-900 border-zinc-900 text-white dark:bg-white dark:border-white dark:text-zinc-900'
                    : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                }`}
              >
                <span>{filterLabels[key]}</span>
                <span
                  className={`min-w-6 text-center text-xs font-bold tabular-nums px-1.5 py-0.5 rounded-full ${
                    isActive
                      ? 'bg-white/20 dark:bg-zinc-900/10'
                      : key === 'overdue' && model.summary.overdueCount > 0
                        ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300'
                        : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                  }`}
                >
                  {counts[key]}
                </span>
              </Link>
            );
          })}
        </nav>
      </header>

      {items.length === 0 ? (
        <div
          className="px-5 py-10 rounded-3xl border border-dashed border-zinc-200 dark:border-zinc-800 text-center"
          data-test="payments-empty"
        >
          <p className="text-sm font-semibold text-zinc-700 dark:text-zinc-200">{empty.text}</p>
          <div className="mt-4">
            {view === 'overdue' ? (
              <Link href="/payments" className={emptyActionClass}>
                {empty.action}
              </Link>
            ) : !isViewer ? (
              <button
                type="button"
                onClick={() => openAddInvoice(undefined, view === 'repeating' ? 'SUBSCRIPTION' : undefined, view === 'repeating')}
                className={emptyActionClass}
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                {empty.action}
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          <ul
            className="rounded-3xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-xs divide-y divide-zinc-100 dark:divide-zinc-800 overflow-hidden"
            data-test="payments-list"
          >
            {items.map((payment) => (
              <li key={payment.key} data-test="payment-row" data-payment-key={payment.key}>
                <PaymentRow
                  payment={payment}
                  today={model.today}
                  currency={currency}
                  canSettle={!isViewer}
                  settling={settlingKey === payment.key}
                  onSettle={() => handleSettle(payment)}
                  onOpen={() => setOpenKey(payment.key)}
                />
              </li>
            ))}
          </ul>
          {isViewer && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 px-1">{t('payments.viewerReason')}</p>
          )}
        </>
      )}

      {openPayment && (
        <PaymentDetailSheet
          payment={openPayment}
          currency={currency}
          canSettle={!isViewer}
          settling={settlingKey === openPayment.key}
          onSettle={async () => {
            await handleSettle(openPayment);
            setOpenKey(null);
          }}
          onClose={() => setOpenKey(null)}
        />
      )}

      {disposition.element}
    </div>
  );
}
