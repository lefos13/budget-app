'use client';

import { DISABLED_MUTED } from '@/lib/disabled-styles';
import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Pencil, Trash2 } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { useApp, type PlannedExpenseItem } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { formatCurrency } from '@/lib/formatters';
import { interpolate } from '@/lib/i18n/translator';
import { apiFetch } from '@/lib/api-client';
import { DispositionModal, type DispositionChoice } from '@/components/savings/disposition-modal';
import { formatCalendarDate } from '@/lib/calendar-date';
import type { UpcomingPayment } from '@/lib/upcoming-payments';
import { PaymentIcon, paymentTypeKey } from './payment-row';
import { RfCodeActions } from '@/components/rf/rf-code-actions';
import { OpenBankButton } from '@/components/rf/open-bank-action';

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
  const { isOffline, walletData, currentUser, openEditInvoice, openEditPlannedExpense, refreshWallet, showToast } = useApp();
  const [confirming, setConfirming] = useState(false);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const cancelButtonRef = useRef<HTMLButtonElement>(null);
  const confirmingTouched = useRef(false);

  /* WCAG 2.4.3: the footer swaps its buttons, so move focus into the confirmation and back to Delete on cancel. */
  useEffect(() => {
    if (!confirmingTouched.current) return;
    (confirming ? cancelButtonRef : deleteButtonRef).current?.focus();
  }, [confirming]);
  const [deleting, setDeleting] = useState(false);
  const [disposition, setDisposition] = useState<{
    bucketName: string;
    leftover: number;
    targets: Array<{ id: string; name: string }>;
  } | null>(null);

  const blockOffline = () => {
    if (!isOffline) return false;
    showToast(t('offline.readOnlyActionNotice'));
    return true;
  };

  const handleEdit = () => {
    if (blockOffline() || !walletData) return;
    if (payment.source === 'PLANNED') {
      /* A carried-over planned payment can sit outside the loaded month, so build the item from the row when it is not in the wallet list. */
      const planned: PlannedExpenseItem = walletData.plannedExpenses.find((p) => p.id === payment.id) ?? {
        id: payment.id,
        walletId: walletData.wallet.id,
        userId: currentUser?.id ?? '',
        categoryId: payment.category?.id ?? null,
        title: payment.title,
        amount: payment.amount,
        expectedDate: payment.dueDate,
        notes: null,
        rfCode: payment.rfCode,
        status: 'PENDING',
        realizedExpenseId: null,
        savingsBucketId: payment.goal?.id ?? null,
        savingsBucket: payment.goal ?? null,
        category: payment.category,
      };
      onClose();
      openEditPlannedExpense(planned);
      return;
    }
    const invoice = walletData.invoices.find((i) => i.id === payment.id);
    if (!invoice) return;
    onClose();
    openEditInvoice(invoice);
  };

  /* Planned payments tied to a closing goal answer 409 until the leftover has a destination; the retry carries that choice. */
  const handleDelete = async (choice?: DispositionChoice) => {
    setDeleting(true);
    try {
      const json = Boolean(choice);
      const headers: Record<string, string> = {
        ...(json ? { 'Content-Type': 'application/json' } : {}),
        ...(currentUser?.id ? { 'x-user-id': currentUser.id } : {}),
      };
      const res =
        payment.source === 'PLANNED'
          ? await apiFetch('/api/planned-expenses/' + encodeURIComponent(payment.id), {
              method: 'DELETE',
              headers,
              credentials: 'include',
              ...(choice ? { body: JSON.stringify({ disposition: choice }) } : {}),
            })
          : await apiFetch('/api/invoices?id=' + encodeURIComponent(payment.id), {
              method: 'DELETE',
              headers,
              credentials: 'include',
            });
      if (res.ok) {
        showToast(interpolate(t('payments.deletedToast'), { title: payment.title }));
        await refreshWallet();
        onClose();
        return;
      }
      if (res.status === 409 && payment.source === 'PLANNED' && !choice && walletData) {
        const body = await res.json().catch(() => null);
        if (body?.error === 'Disposition required') {
          const sRes = await apiFetch(`/api/wallets/${walletData.wallet.id}/savings`, {
            headers: currentUser?.id ? { 'x-user-id': currentUser.id } : {},
            credentials: 'include',
          });
          const sJson = sRes.ok ? await sRes.json().catch(() => null) : null;
          const buckets: Array<{ id: string; name: string; status: string }> = sJson?.buckets ?? [];
          setDisposition({
            bucketName: payment.goal?.name ?? '',
            leftover: Number(body.leftover) || 0,
            targets: buckets.filter((b) => b.id !== body.bucketId && b.status === 'ACTIVE').map((b) => ({ id: b.id, name: b.name })),
          });
          return;
        }
      }
      showToast(t('payments.deleteFailed'));
    } catch (err) {
      console.error('Failed to delete payment:', err);
      showToast(t('payments.deleteFailed'));
    } finally {
      setDeleting(false);
    }
  };

  const rows: Array<{ label: string; value: React.ReactNode; stacked?: boolean }> = [
    { label: t('payments.detailType'), value: t(paymentTypeKey(payment)) },
    { label: t('payments.detailDue'), value: formatCalendarDate(payment.dueDate, 'EEEE d MMMM yyyy', dateLocale) },
  ];
  if (payment.repeatInterval) {
    rows.push({ label: t('payments.detailRepeats'), value: t(`bills.intervals.${payment.repeatInterval.toLowerCase()}`) });
  }
  if (payment.category) {
    rows.push({
      label: t('payments.detailCategory'),
      value: (
        <span key="c" className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: payment.category.color }} aria-hidden="true" />
          {payment.category.name}
        </span>
      ),
    });
  }
  if (payment.goal) rows.push({ label: t('payments.detailGoal'), value: payment.goal.name });
  if (payment.rfCode) {
    rows.push({
      label: t('rfCode.label'),
      value: <RfCodeActions key="rf" rfCode={payment.rfCode} title={payment.title} align="start" />,
      stacked: true,
    });
  }
  if (payment.reference) {
    rows.push({
      label: t('payments.detailReference'),
      value: <span key="r" className="font-mono break-all select-all">{payment.reference}</span>,
    });
  }

  return (
    <Dialog
      onClose={onClose}
      dismissible={!settling && !deleting}
      size="sm"
      icon={<PaymentIcon payment={payment} />}
      title={<span className="break-words">{payment.title}</span>}
      footer={
        canSettle && confirming ? (
          <div className="w-full flex flex-col gap-3">
            <p className="text-sm font-medium text-rose-700 dark:text-rose-300">{t('payments.deleteConfirm')}</p>
            <div className="flex gap-2">
              <button
                ref={cancelButtonRef}
                type="button"
                disabled={deleting}
                onClick={() => setConfirming(false)}
                className="flex-1 min-h-12 px-4 rounded-2xl text-sm font-semibold text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 cursor-pointer disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                disabled={deleting} aria-disabled={isOffline || undefined}
                title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                onClick={() => { if (!blockOffline()) void handleDelete(); }}
                data-test="payment-detail-confirm-delete"
                className={`flex-1 min-h-12 px-4 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold cursor-pointer ${DISABLED_MUTED}`}
              >
                {deleting ? t('common.processing') : t('common.delete')}
              </button>
            </div>
          </div>
        ) : (
        <div className="w-full flex flex-col gap-2">
          {payment.rfCode && (
            <OpenBankButton
              payment={{
                key: payment.key,
                title: payment.title,
                amount: payment.amount,
                rfCode: payment.rfCode,
                currency,
              }}
              variant="secondary"
              showChangeBank
              stackedModal
            />
          )}
          {canSettle ? (
            <>
            <button
              type="button"
              onClick={onSettle}
              disabled={settling} aria-disabled={isOffline || undefined}
              title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
              data-test="payment-detail-settle"
              className={`min-h-12 py-2.5 w-full px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${DISABLED_MUTED}`}
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              {settling ? t('common.processing') : t('common.markPaid')}
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                ref={deleteButtonRef}
                type="button"
                onClick={() => { if (!blockOffline()) { confirmingTouched.current = true; setConfirming(true); } }}
                aria-disabled={isOffline || undefined}
                title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                data-test="payment-detail-delete"
                className={`min-h-12 px-3 rounded-2xl text-sm font-bold text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 inline-flex items-center justify-center gap-2 cursor-pointer ${DISABLED_MUTED}`}
              >
                <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                {t('common.delete')}
              </button>
              <button
                type="button"
                onClick={handleEdit}
                aria-disabled={isOffline || undefined}
                title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                data-test="payment-detail-edit"
                className={`min-h-12 px-3 rounded-2xl text-sm font-bold border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-zinc-800 dark:text-zinc-100 inline-flex items-center justify-center gap-2 cursor-pointer ${DISABLED_MUTED}`}
              >
                <Pencil className="w-4 h-4 shrink-0" aria-hidden="true" />
                {t('expenseEdit.edit')}
              </button>
            </div>
            </>
          ) : (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 w-full text-center">{t('payments.viewerReason')}</p>
          )}
        </div>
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
        {rows.map(({ label, value, stacked }) =>
          stacked ? (
            <div key={label} className="flex flex-col gap-1.5 py-2.5">
              <dt className="text-zinc-500 dark:text-zinc-400">{label}</dt>
              <dd className="font-semibold text-zinc-900 dark:text-zinc-100 min-w-0">{value}</dd>
            </div>
          ) : (
            <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
              <dt className="text-zinc-500 dark:text-zinc-400 shrink-0">{label}</dt>
              <dd className="font-semibold text-zinc-900 dark:text-zinc-100 text-right min-w-0">{value}</dd>
            </div>
          )
        )}
      </dl>
      {payment.goal && canSettle && (
        <p className="mt-3 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">{t('payments.savingsHint')}</p>
      )}
      {disposition && (
        <DispositionModal
          bucketName={disposition.bucketName}
          leftover={disposition.leftover}
          targets={disposition.targets}
          onConfirm={async (c) => {
            setDisposition(null);
            await handleDelete(c);
          }}
          onClose={() => setDisposition(null)}
        />
      )}
    </Dialog>
  );
}
