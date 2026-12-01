'use client';

import { DISABLED_MUTED } from '@/lib/disabled-styles';
import React, { useState } from 'react';
import { Pencil, Trash2, Receipt, Undo2 } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { useApp, type ExpenseItem } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { formatCurrency } from '@/lib/formatters';
import { formatCalendarDate } from '@/lib/calendar-date';
import { displayMemberName } from '@/lib/account-deletion';
import { apiFetch } from '@/lib/api-client';

interface ExpenseDetailSheetProps {
  expense: ExpenseItem;
  onClose: () => void;
}

/*
 * One expense in full: everything the compact row leaves out (notes, where it came from, how much
 * a goal paid) with edit and delete in the pinned footer. Delete asks again in the same footer.
 * Used by Expenses and by the Month screen's recent rows.
 */
export function ExpenseDetailSheet({ expense, onClose }: ExpenseDetailSheetProps) {
  const { walletData, openEditExpense, refreshWallet, showToast, currentUser, isOffline } = useApp();
  const { t, dateLocale } = useTranslation();
  const blockOffline = () => {
    if (!isOffline) return false;
    showToast(t('offline.readOnlyActionNotice'));
    return true;
  };
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const currency = walletData?.wallet.currency ?? 'EUR';
  const canEdit = walletData?.userRole !== 'VIEWER';
  const fromGoal = Math.min(Math.max(0, expense.savingsFundedAmount ?? 0), expense.amount);
  const origin =
    expense.invoiceId || expense.plannedSource ? t('expenses.detail.originSettled') : t('expenses.detail.originDirect');
  /*
   * A settled payment's expense belongs to its payment: deleting it would leave the payment PAID
   * while its money disappeared from the month. Its action is the reverse — undo the settlement —
   * which reopens the payment and removes this expense together (a goal-funded payment is not
   * reversible, and the server says so).
   */
  const settled = Boolean(expense.invoiceId || expense.plannedSource);
  const [undoing, setUndoing] = useState(false);

  const headers = (json: boolean): Record<string, string> => ({
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...(currentUser?.id ? { 'x-user-id': currentUser.id } : {}),
  });

  const handleUndoSettlement = async () => {
    const path = expense.invoiceId
      ? `/api/invoices/${expense.invoiceId}/unpay`
      : `/api/planned-expenses/${expense.plannedSource!.id}/unrealize`;
    setUndoing(true);
    try {
      const res = await apiFetch(path, { method: 'POST', headers: headers(false), credentials: 'include' });
      if (res.ok) {
        showToast(t('payments.undoneToast').replace('{title}', expense.title));
        await refreshWallet();
        onClose();
        return;
      }
      showToast(res.status === 409 ? t('expenses.detail.undoGoalLinked') : t('expenses.detail.undoFailed'));
    } catch (err) {
      console.error('Failed to undo settlement:', err);
      showToast(t('expenses.detail.undoFailed'));
    } finally {
      setUndoing(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      const res = await apiFetch(`/api/expenses?id=${expense.id}`, {
        method: 'DELETE',
        headers: headers(false),
        credentials: 'include',
      });
      if (res.ok) {
        showToast(interpolate(t('expenses.deletedToast'), { title: expense.title }));
        await refreshWallet();
        onClose();
      } else {
        showToast(t('expenses.detail.deleteFailed'));
      }
    } catch (err) {
      console.error('Failed to delete expense:', err);
      showToast(t('expenses.detail.deleteFailed'));
    } finally {
      setDeleting(false);
    }
  };

  const rows: Array<[string, React.ReactNode]> = [
    [t('expenses.detail.date'), formatCalendarDate(expense.date, 'EEEE d MMMM yyyy', dateLocale)],
  ];
  if (expense.category) {
    rows.push([
      t('expenses.detail.category'),
      <span key="c" className="inline-flex items-center gap-1.5">
        <span className="size-2 rounded-full shrink-0" style={{ backgroundColor: expense.category.color }} aria-hidden="true" />
        {expense.category.name}
      </span>,
    ]);
  }
  rows.push([t('expenses.detail.paidBy'), displayMemberName(expense.user, t('common.formerMember'))]);
  rows.push([t('expenses.detail.origin'), origin]);
  if (fromGoal > 0) {
    rows.push([t('expenses.detail.fromGoal'), <span key="g" className="tabular-nums">{formatCurrency(fromGoal, currency)}</span>]);
    rows.push([
      t('expenses.detail.fromBudget'),
      <span key="b" className="tabular-nums">{formatCurrency(expense.amount - fromGoal, currency)}</span>,
    ]);
  }

  return (
    <Dialog
      onClose={onClose}
      dismissible={!deleting && !undoing}
      size="sm"
      icon={
        <div className="size-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center border border-emerald-200/80 dark:border-emerald-800/60">
          <Receipt className="w-5 h-5" aria-hidden="true" />
        </div>
      }
      title={<span className="break-words" data-test="expense-detail-title">{expense.title}</span>}
      footer={
        !canEdit ? (
          <p className="text-xs text-zinc-500 dark:text-zinc-400 w-full text-center">{t('expenses.detail.viewerReason')}</p>
        ) : settled ? (
          <div className="w-full flex flex-col gap-2">
            <button
              type="button"
              disabled={undoing} aria-disabled={isOffline || undefined}
              title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
              onClick={() => { if (!blockOffline()) void handleUndoSettlement(); }}
              data-test="expense-detail-undo"
              className={`min-h-12 px-4 rounded-2xl text-sm font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 inline-flex items-center justify-center gap-2 cursor-pointer ${DISABLED_MUTED}`}
            >
              <Undo2 className="w-4 h-4" aria-hidden="true" />
              {undoing ? t('common.processing') : t('expenses.detail.undoSettlement')}
            </button>
            <button
              type="button"
              onClick={() => {
                if (blockOffline()) return;
                onClose();
                openEditExpense(expense);
              }}
              aria-disabled={isOffline || undefined}
              title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
              data-test="expense-detail-edit"
              className={`min-h-12 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer ${DISABLED_MUTED}`}
            >
              <Pencil className="w-4 h-4" aria-hidden="true" />
              {t('expenseEdit.edit')}
            </button>
          </div>
        ) : confirming ? (
          <div className="w-full flex flex-col gap-3">
            <p className="text-sm font-medium text-rose-700 dark:text-rose-300">{t('expenses.deleteConfirm')}</p>
            <div className="flex gap-2">
              <button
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
                data-test="expense-detail-confirm-delete"
                className={`flex-1 min-h-12 px-4 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-bold cursor-pointer ${DISABLED_MUTED}`}
              >
                {deleting ? t('common.processing') : t('common.delete')}
              </button>
            </div>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={() => { if (!blockOffline()) setConfirming(true); }}
              aria-disabled={isOffline || undefined}
              title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
              data-test="expense-detail-delete"
              className={`min-h-12 px-4 rounded-2xl text-sm font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 inline-flex items-center justify-center gap-2 cursor-pointer ${DISABLED_MUTED}`}
            >
              <Trash2 className="w-4 h-4" aria-hidden="true" />
              {t('common.delete')}
            </button>
            <button
              type="button"
              onClick={() => {
                if (blockOffline()) return;
                onClose();
                openEditExpense(expense);
              }}
              aria-disabled={isOffline || undefined}
              title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
              data-test="expense-detail-edit"
              className={`min-h-12 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer ${DISABLED_MUTED}`}
            >
              <Pencil className="w-4 h-4" aria-hidden="true" />
              {t('expenseEdit.edit')}
            </button>
          </>
        )
      }
    >
      <p className="text-3xl font-black tracking-tight text-zinc-900 dark:text-white tabular-nums" data-test="expense-detail-amount">
        {formatCurrency(expense.amount, currency)}
      </p>
      <dl className="mt-4 divide-y divide-zinc-100 dark:divide-zinc-800 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
            <dt className="text-zinc-500 dark:text-zinc-400 shrink-0">{label}</dt>
            <dd className="font-semibold text-zinc-900 dark:text-zinc-100 text-right min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {expense.notes && (
        <div className="mt-3">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-400">{t('expenses.detail.notes')}</p>
          <p className="mt-1 text-sm text-zinc-700 dark:text-zinc-300 whitespace-pre-wrap break-words">{expense.notes}</p>
        </div>
      )}
    </Dialog>
  );
}
