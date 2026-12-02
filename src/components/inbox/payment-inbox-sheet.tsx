'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Check, Clock, Inbox, Pencil, Sparkles, Wallet as WalletIcon, X } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { usePaymentInbox } from '@/context/PaymentInboxContext';
import { interpolate } from '@/lib/i18n/translator';
import { formatCurrency, formatDate } from '@/lib/formatters';
import { formatCalendarDate, userTodayCalendarDateKey } from '@/lib/calendar-date';
import { parseAmountInput } from '@/lib/add-form';
import { lookupMerchantMemory, type QueuedDetectedPayment, type UpcomingMatch } from '@/lib/payment-inbox';
import { apiFetch } from '@/lib/api-client';
import { DISABLED_MUTED } from '@/lib/disabled-styles';

const FIELD =
  'w-full min-h-11 px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/50 text-base sm:text-sm text-zinc-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500';
const LABEL = 'block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5';

type CategoryOption = { id: string; name: string };

function sourcePills(item: QueuedDetectedPayment): string[] {
  if (item.sourceApps.length > 0) return item.sourceApps;
  return item.sourceApp ? [item.sourceApp] : [];
}

function InboxItemCard({ item, match }: { item: QueuedDetectedPayment; match: UpcomingMatch | null }) {
  const { walletData, wallets, activeWalletId, selectedMonth, currentUser, isOffline } = useApp();
  const { t, dateLocale } = useTranslation();
  const { approveAsExpense, settleMatchedPayment, dismissItem } = usePaymentInbox();

  const memory = useMemo(
    () => (currentUser ? lookupMerchantMemory(currentUser.id, item.merchant) : null),
    [currentUser, item.merchant],
  );

  const defaultWalletId = useMemo(() => {
    const remembered = memory?.walletId;
    if (remembered && wallets.some((wallet) => wallet.id === remembered)) return remembered;
    if (activeWalletId && wallets.some((wallet) => wallet.id === activeWalletId)) return activeWalletId;
    return wallets[0]?.id ?? '';
  }, [activeWalletId, memory?.walletId, wallets]);

  const [walletId, setWalletId] = useState(defaultWalletId);
  const [title, setTitle] = useState(memory?.titleOverride || item.merchant);
  const [amount, setAmount] = useState(item.amount.toFixed(2));
  const [date, setDate] = useState(userTodayCalendarDateKey());
  const [categoryId, setCategoryId] = useState(memory?.categoryId ?? '');
  const [isEditing, setIsEditing] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [isSettling, setIsSettling] = useState(false);
  const [isDismissing, setIsDismissing] = useState(false);

  const [remoteCategories, setRemoteCategories] = useState<{
    walletId: string;
    categories: CategoryOption[];
  } | null>(null);
  useEffect(() => {
    if (!walletId || walletId === activeWalletId) return;

    let cancelled = false;
    void apiFetch(
      `/api/wallets/${walletId}?month=${encodeURIComponent(selectedMonth)}&today=${userTodayCalendarDateKey()}`,
      {
        headers: currentUser ? { 'x-user-id': currentUser.id } : {},
        credentials: 'include',
      },
    )
      .then(async (res) => {
        if (cancelled) return;
        const json = res.ok ? await res.json().catch(() => null) : null;
        if (cancelled) return;
        const list = Array.isArray(json?.categories) ? json.categories : [];
        setRemoteCategories({
          walletId,
          categories: list.map((category: { id: string; name: string }) => ({
            id: category.id,
            name: category.name,
          })),
        });
      })
      .catch(() => {
        // The dropdown shows only General until the target budget's categories arrive.
      });

    return () => {
      cancelled = true;
    };
  }, [activeWalletId, currentUser, selectedMonth, walletData, walletId]);

  const categories = useMemo<CategoryOption[]>(() => {
    if (walletId === activeWalletId) {
      return (walletData?.categories ?? []).map((category) => ({
        id: category.id,
        name: category.name,
      }));
    }
    return remoteCategories?.walletId === walletId ? remoteCategories.categories : [];
  }, [activeWalletId, remoteCategories, walletData, walletId]);

  /* A remembered category from another budget is not selectable; the dropdown falls back to General. */
  const selectedCategoryId = categoryId && categories.some((category) => category.id === categoryId) ? categoryId : '';

  const currency =
    wallets.find((wallet) => wallet.id === walletId)?.currency || walletData?.wallet.currency || item.currency;
  const walletName = wallets.find((wallet) => wallet.id === walletId)?.name ?? '';
  const categoryName = categories.find((category) => category.id === selectedCategoryId)?.name;
  const amountValue = parseAmountInput(amount);
  const canApprove = Boolean(walletId) && amountValue !== null && amountValue > 0;
  const capturedLabel = formatDate(new Date(item.capturedAtMs), 'd MMM, HH:mm', dateLocale);

  const handleApprove = async () => {
    if (!canApprove || amountValue === null || isApproving) return;
    setIsApproving(true);
    try {
      await approveAsExpense(item, {
        title: title.trim() || item.merchant,
        amount: amountValue,
        date,
        categoryId: selectedCategoryId || null,
        walletId,
      });
    } finally {
      setIsApproving(false);
    }
  };

  const handleSettle = async () => {
    if (!match || isSettling) return;
    setIsSettling(true);
    try {
      await settleMatchedPayment(item, match.payment);
    } finally {
      setIsSettling(false);
    }
  };

  const handleDismiss = async () => {
    if (isDismissing) return;
    setIsDismissing(true);
    try {
      await dismissItem(item);
    } finally {
      setIsDismissing(false);
    }
  };

  return (
    <div
      data-test="inbox-item"
      className="min-w-0 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/80 p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-black text-zinc-900 dark:text-white break-words">{item.merchant}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {sourcePills(item).map((source) => (
              <span
                key={source}
                className="inline-flex items-center rounded-md bg-zinc-100 dark:bg-zinc-800 px-1.5 py-0.5 text-chip font-semibold text-zinc-600 dark:text-zinc-300"
              >
                {source}
              </span>
            ))}
            <span className="inline-flex items-center gap-1 text-chip font-medium text-zinc-500 dark:text-zinc-400">
              <Clock className="h-3 w-3" aria-hidden="true" />
              {capturedLabel}
            </span>
          </div>
        </div>
        <p className="shrink-0 text-right text-lg font-black tabular-nums break-words text-zinc-900 dark:text-white">
          {formatCurrency(item.amount, item.currency)}
        </p>
      </div>

      {match && (
        <div
          data-test="inbox-match-card"
          className="mt-3 rounded-xl border border-emerald-200/80 dark:border-emerald-800/60 bg-emerald-50/80 dark:bg-emerald-950/30 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-chip font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                {t('paymentInbox.matchedTitle')}
              </p>
              <p className="mt-0.5 text-sm font-bold text-emerald-950 dark:text-emerald-100 break-words">
                {match.payment.title}
              </p>
              <p className="text-xs font-medium text-emerald-800/80 dark:text-emerald-200/80">
                {interpolate(t('paymentInbox.dueOn'), {
                  date: formatCalendarDate(match.payment.dueDate, 'd MMM', dateLocale),
                })}
              </p>
            </div>
            <button
              type="button"
              data-test="inbox-match-settle"
              onClick={handleSettle}
              aria-disabled={isOffline || undefined}
              className={`min-h-11 shrink-0 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-md shadow-emerald-600/20 transition-colors hover:bg-emerald-700 cursor-pointer inline-flex items-center justify-center gap-1.5 ${DISABLED_MUTED}`}
            >
              <Check className="h-4 w-4" aria-hidden="true" />
              <span>{t('paymentInbox.matchSettle')}</span>
            </button>
          </div>
        </div>
      )}

      <div className="mt-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/30 p-3">
        <div className="flex items-center justify-between gap-2">
          <p className="min-w-0 text-[11px] leading-tight font-bold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
            {t('paymentInbox.approveTitle')}
          </p>
          <button
            type="button"
            data-test="inbox-item-edit"
            onClick={() => setIsEditing((open) => !open)}
            className="min-h-11 px-3 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap"
          >
            {isEditing ? (
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{isEditing ? t('paymentInbox.doneEditing') : t('paymentInbox.edit')}</span>
          </button>
        </div>

        {memory && (
          <span className="mt-2 inline-flex items-center gap-1 rounded-md bg-indigo-100 dark:bg-indigo-950 px-2 py-0.5 text-chip font-bold text-indigo-700 dark:text-indigo-300">
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            {t('paymentInbox.rememberedDefault')}
          </span>
        )}

        {!isEditing && (
          <div className="mt-2 grid grid-cols-1 gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 sm:grid-cols-2">
            <span className="inline-flex min-w-0 items-center gap-1.5 break-words">
              <WalletIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {walletName}
            </span>
            <span className="min-w-0 break-words">
              {t('paymentInbox.categoryLabel')}: {categoryName ?? t('paymentInbox.generalCategory')}
            </span>
            <span className="min-w-0 break-words">
              {t('paymentInbox.dateLabel')}: {formatCalendarDate(date, 'd MMM yyyy', dateLocale)}
            </span>
            <span className="min-w-0 break-words tabular-nums">
              {t('paymentInbox.amountLabel')}: {formatCurrency(amountValue ?? item.amount, currency)}
            </span>
          </div>
        )}

        {isEditing && (
          <div className="mt-3 space-y-3">
            <div>
              <label className={LABEL} htmlFor={`inbox-title-${item.id}`}>
                {t('paymentInbox.titleLabel')}
              </label>
              <input
                id={`inbox-title-${item.id}`}
                data-test="inbox-item-title"
                type="text"
                maxLength={120}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className={FIELD}
              />
            </div>
            <div>
              <label className={LABEL} htmlFor={`inbox-amount-${item.id}`}>
                {t('paymentInbox.amountLabel')} ({currency})
              </label>
              <input
                id={`inbox-amount-${item.id}`}
                data-test="inbox-item-amount"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                className={`${FIELD} font-bold tabular-nums`}
              />
            </div>
            <div>
              <label className={LABEL} htmlFor={`inbox-date-${item.id}`}>
                {t('paymentInbox.dateLabel')}
              </label>
              <input
                id={`inbox-date-${item.id}`}
                data-test="inbox-item-date"
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                className={FIELD}
              />
            </div>
            {wallets.length > 1 && (
              <div>
                <label className={LABEL} htmlFor={`inbox-wallet-${item.id}`}>
                  {t('paymentInbox.walletLabel')}
                </label>
                <select
                  id={`inbox-wallet-${item.id}`}
                  data-test="inbox-item-wallet"
                  value={walletId}
                  onChange={(event) => setWalletId(event.target.value)}
                  className={FIELD}
                >
                  {wallets.map((wallet) => (
                    <option key={wallet.id} value={wallet.id}>
                      {wallet.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className={LABEL} htmlFor={`inbox-category-${item.id}`}>
                {t('paymentInbox.categoryLabel')}
              </label>
              <select
                id={`inbox-category-${item.id}`}
                data-test="inbox-item-category"
                value={selectedCategoryId}
                onChange={(event) => setCategoryId(event.target.value)}
                className={FIELD}
              >
                <option value="">{t('paymentInbox.generalCategory')}</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <button
            type="button"
            data-test="inbox-approve-expense"
            onClick={handleApprove}
            disabled={isApproving || !canApprove}
            aria-disabled={isOffline || undefined}
            className={`min-h-11 w-full sm:w-auto rounded-xl px-4 py-2 text-sm font-bold transition-colors cursor-pointer inline-flex ${
              match
                ? 'border border-indigo-200 dark:border-indigo-700/80 bg-white dark:bg-zinc-900 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40'
                : 'bg-indigo-600 text-white shadow-md shadow-indigo-600/20 hover:bg-indigo-700'
            } items-center justify-center gap-1.5 disabled:cursor-not-allowed ${DISABLED_MUTED}`}
          >
            <Check className="h-4 w-4" aria-hidden="true" />
            <span>{t('paymentInbox.approveExpense')}</span>
          </button>
          <button
            type="button"
            data-test="inbox-item-dismiss"
            onClick={handleDismiss}
            disabled={isDismissing}
            className="min-h-11 w-full sm:w-auto rounded-xl border border-zinc-200 dark:border-zinc-700 bg-transparent px-4 py-2 text-sm font-bold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>{t('paymentInbox.dismiss')}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/** The inbox sheet, mounted once by `PaymentInboxProvider` so every banner opens the same queue. */
export function PaymentInboxSheet() {
  const { currentUser } = useApp();
  const { t } = useTranslation();
  const { isOpen, closeInbox, items, matchesByItemId, dismissAll } = usePaymentInbox();
  const [isConfirmingDismissAll, setIsConfirmingDismissAll] = useState(false);
  const [isDismissingAll, setIsDismissingAll] = useState(false);

  /* Detected payments that match an upcoming bill come first; order is otherwise preserved. */
  const sortedItems = useMemo(
    () => [...items.filter((item) => matchesByItemId[item.id]), ...items.filter((item) => !matchesByItemId[item.id])],
    [items, matchesByItemId],
  );

  if (!isOpen || !currentUser) return null;

  const handleClose = () => {
    setIsConfirmingDismissAll(false);
    closeInbox();
  };

  const handleDismissAll = async () => {
    if (isDismissingAll) return;
    if (!isConfirmingDismissAll) {
      setIsConfirmingDismissAll(true);
      return;
    }
    setIsDismissingAll(true);
    try {
      await dismissAll();
      setIsConfirmingDismissAll(false);
    } finally {
      setIsDismissingAll(false);
    }
  };

  return (
    <Dialog
      size="lg"
      fitVisualViewport
      onClose={handleClose}
      dismissible={!isDismissingAll}
      icon={
        <div className="flex size-10 items-center justify-center rounded-xl border border-indigo-200 dark:border-indigo-800/50 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400">
          <Inbox className="h-5 w-5" aria-hidden="true" />
        </div>
      }
      title={t('paymentInbox.sheetTitle')}
      description={<span className="block max-[360px]:line-clamp-2">{t('paymentInbox.sheetDescription')}</span>}
      footer={
        items.length > 1 ? (
          isConfirmingDismissAll ? (
            <div className="w-full space-y-2">
              <p className="text-xs font-semibold text-zinc-600 dark:text-zinc-300 text-pretty">
                {interpolate(t('paymentInbox.dismissAllConfirm'), {
                  count: items.length,
                })}{' '}
                {t('paymentInbox.dismissAllHint')}
              </p>
              <div className="grid grid-cols-1 min-[400px]:grid-cols-2 sm:flex sm:justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsConfirmingDismissAll(false)}
                  disabled={isDismissingAll}
                  className="min-h-11 px-4 whitespace-nowrap rounded-xl border border-zinc-200 dark:border-zinc-700 py-2 text-sm font-bold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {t('paymentInbox.cancel')}
                </button>
                <button
                  type="button"
                  data-test="inbox-dismiss-all-confirm"
                  onClick={handleDismissAll}
                  disabled={isDismissingAll}
                  className="min-h-11 px-4 whitespace-nowrap rounded-xl bg-rose-600 hover:bg-rose-700 text-white py-2 text-sm font-bold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {t('paymentInbox.dismissAllConfirmAction')}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              data-test="inbox-dismiss-all"
              onClick={handleDismissAll}
              disabled={isDismissingAll}
              className="min-h-11 rounded-xl px-4 py-2 whitespace-nowrap text-sm font-bold text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer disabled:opacity-50"
            >
              {t('paymentInbox.dismissAll')}
            </button>
          )
        ) : undefined
      }
    >
      <div data-test="payment-inbox-sheet" className="space-y-3">
        {items.length === 0 ? (
          <p className="py-8 text-center text-sm font-semibold text-zinc-500 dark:text-zinc-400">
            {t('paymentInbox.emptyState')}
          </p>
        ) : (
          sortedItems.map((item) => (
            <InboxItemCard key={item.id} item={item} match={matchesByItemId[item.id] ?? null} />
          ))
        )}
      </div>
    </Dialog>
  );
}
