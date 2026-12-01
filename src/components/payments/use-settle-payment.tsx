'use client';

import { useState } from 'react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { monthKeyOfCalendarDate, userTodayCalendarDateKey } from '@/lib/calendar-date';
import { compareMonthKeys } from '@/lib/month';
import type { UpcomingPayment } from '@/lib/upcoming-payments';
import { useSavings } from '@/components/savings/use-savings';
import { useDisposition, type DispositionChoice } from '@/components/savings/disposition-modal';
import { apiFetch } from '@/lib/api-client';

/*
 * Εξόφληση of one upcoming payment, as the Payments screen does it: bills go to the paid-bill
 * endpoint, one-off planned payments to "mark as spent" (which keeps the savings-funded split on the
 * server and may ask where a closed goal's leftover goes). A payment from an earlier month is dated
 * on its due day so it stays in its own month. Every settle toasts with Αναίρεση, which reverts the
 * created expense and the rolled-forward next occurrence (a goal-linked one-off cannot be undone, so
 * it gets no button). Render `element` once for the disposition dialog.
 */
export function useSettlePayment() {
  const { refreshWallet, showToast, currentUser, isOffline } = useApp();
  const { t } = useTranslation();
  const [settlingKey, setSettlingKey] = useState<string | null>(null);
  const { data: savings, staleData: staleSavings } = useSavings();
  const disposition = useDisposition((savings ?? staleSavings)?.buckets ?? []);

  const isPastMonth = (payment: UpcomingPayment) =>
    compareMonthKeys(monthKeyOfCalendarDate(payment.dueDate), userTodayCalendarDateKey().slice(0, 7)) < 0;

  const headers = (json: boolean): Record<string, string> => ({
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...(currentUser?.id ? { 'x-user-id': currentUser.id } : {}),
  });

  /* Toast with an undo that calls the matching revert endpoint, then refreshes every screen. */
  const settledToast = (payment: UpcomingPayment) => {
    const message = t('payments.settleToast').replace('{title}', payment.title);
    if (payment.source === 'PLANNED' && payment.goal) return showToast(message);
    const path =
      payment.source === 'PLANNED'
        ? `/api/planned-expenses/${payment.id}/unrealize`
        : `/api/invoices/${payment.id}/unpay`;
    showToast(message, {
      label: t('payments.undo'),
      onAction: async () => {
        try {
          const res = await apiFetch(path, { method: 'POST', headers: headers(false), credentials: 'include' });
          showToast(
            res.ok ? t('payments.undoneToast').replace('{title}', payment.title) : t('payments.undoFailed')
          );
        } catch {
          showToast(t('payments.undoFailed'));
        }
        await refreshWallet();
      },
    });
  };

  const settleInvoice = async (payment: UpcomingPayment) => {
    const body = isPastMonth(payment) ? JSON.stringify({ paidDate: payment.dueDate }) : undefined;
    const res = await apiFetch(`/api/invoices/${payment.id}/pay`, {
      method: 'POST',
      headers: headers(Boolean(body)),
      credentials: 'include',
      ...(body ? { body } : {}),
    });
    if (res.ok) {
      settledToast(payment);
      await refreshWallet();
    } else {
      showToast(t(res.status === 403 ? 'payments.settleForbidden' : 'payments.settleFailed'));
    }
  };

  const settlePlanned = async (payment: UpcomingPayment, choice?: DispositionChoice): Promise<void> => {
    const body: Record<string, unknown> = {};
    if (isPastMonth(payment)) body.date = payment.dueDate;
    if (choice) body.disposition = choice;
    const res = await apiFetch(`/api/planned-expenses/${payment.id}/realize`, {
      method: 'POST',
      headers: headers(true),
      credentials: 'include',
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (res.ok) {
      settledToast(payment);
      await refreshWallet();
    } else if (res.status === 409 && json?.error === 'Disposition required') {
      disposition.ask(json.bucketId, json.leftover, async (c) => {
        await settle(payment, c);
        return true;
      });
    } else if (res.status === 409) {
      showToast(t('payments.alreadySettled'));
      await refreshWallet();
    } else {
      showToast(t(res.status === 403 ? 'payments.settleForbidden' : 'payments.settleFailed'));
    }
  };

  const settle = async (payment: UpcomingPayment, choice?: DispositionChoice) => {
    if (isOffline) {
      showToast(t('offline.readOnlyActionNotice'));
      return;
    }
    setSettlingKey(payment.key);
    try {
      if (payment.source === 'PLANNED') await settlePlanned(payment, choice);
      else await settleInvoice(payment);
    } catch (err) {
      console.error('Failed to settle payment:', err);
      showToast(t('payments.settleFailed'));
    } finally {
      setSettlingKey(null);
    }
  };

  return { settlingKey, settle: (payment: UpcomingPayment) => settle(payment), element: disposition.element };
}
