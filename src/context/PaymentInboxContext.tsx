'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { apiFetch } from '@/lib/api-client';
import type { CalendarDate } from '@/lib/calendar-date';
import {
  deduplicateDetectedPayments,
  matchUpcomingPayment,
  rememberMerchantMapping,
  type DetectedPayment,
  type QueuedDetectedPayment,
  type UpcomingMatch,
} from '@/lib/payment-inbox';
import { createPaymentInboxAdapter } from '@/lib/payment-inbox-adapter';
import { useSettlePayment } from '@/components/payments/use-settle-payment';
import { PaymentInboxSheet } from '@/components/inbox/payment-inbox-sheet';

export interface ApproveExpenseInput {
  title: string;
  amount: number;
  date: CalendarDate;
  categoryId: string | null;
  walletId: string;
}

interface PaymentInboxContextType {
  /** Every detected payment from the adapter, before cross-app deduplication. */
  rawItems: DetectedPayment[];
  /** Deduplicated queue the UI renders. */
  items: QueuedDetectedPayment[];
  pendingCount: number;
  isOpen: boolean;
  openInbox: () => void;
  closeInbox: () => void;
  refreshInbox: () => Promise<void>;
  matchesByItemId: Record<string, UpcomingMatch | null>;
  approveAsExpense: (item: QueuedDetectedPayment, input: ApproveExpenseInput) => Promise<boolean>;
  settleMatchedPayment: (item: QueuedDetectedPayment, payment: UpcomingMatch['payment']) => Promise<boolean>;
  dismissItem: (item: QueuedDetectedPayment) => Promise<void>;
  dismissAll: () => Promise<void>;
}

const PaymentInboxContext = createContext<PaymentInboxContextType | undefined>(undefined);

/**
 * The on-device pending-payments queue.
 *
 * Mounted inside `BiometricLockGate`, so the queue never renders behind the lock screen. Items are
 * only removed after the server confirms an approval or a settlement; a failed or offline action
 * leaves the detected payment in place.
 */
export function PaymentInboxProvider({ children }: { children: React.ReactNode }) {
  const { walletData, currentUser, isOffline, showToast, refreshWallet } = useApp();
  const { t } = useTranslation();
  const [adapter] = useState(() => createPaymentInboxAdapter());
  const [rawItems, setRawItems] = useState<DetectedPayment[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const { settle, element: dispositionElement } = useSettlePayment();

  const refreshInbox = useCallback(async () => {
    try {
      setRawItems(await adapter.listPending());
    } catch {
      setRawItems([]);
    }
  }, [adapter]);

  useEffect(() => {
    let active = true;
    void adapter
      .listPending()
      .then((items) => {
        if (active) setRawItems(items);
      })
      .catch(() => {
        if (active) setRawItems([]);
      });

    const unsubscribe = adapter.subscribe?.(() => {
      void adapter
        .listPending()
        .then((items) => {
          if (active) setRawItems(items);
        })
        .catch(() => {});
    });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [adapter]);

  const items = useMemo(() => deduplicateDetectedPayments(rawItems), [rawItems]);

  const matchesByItemId = useMemo(() => {
    const upcoming = walletData?.upcomingPayments.items ?? [];
    const result: Record<string, UpcomingMatch | null> = {};
    for (const item of items) result[item.id] = matchUpcomingPayment(item, upcoming);
    return result;
  }, [items, walletData?.upcomingPayments.items]);

  const openInbox = useCallback(() => setIsOpen(true), []);
  const closeInbox = useCallback(() => setIsOpen(false), []);

  const approveAsExpense = useCallback(
    async (item: QueuedDetectedPayment, input: ApproveExpenseInput): Promise<boolean> => {
      if (isOffline) {
        showToast(t('offline.readOnlyActionNotice'));
        return false;
      }

      try {
        const res = await apiFetch('/api/expenses', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(currentUser ? { 'x-user-id': currentUser.id } : {}),
          },
          credentials: 'include',
          body: JSON.stringify({
            walletId: input.walletId,
            title: input.title,
            amount: input.amount,
            date: input.date,
            categoryId: input.categoryId,
          }),
        });

        if (!res.ok) {
          showToast(t('paymentInbox.approveFailedToast'));
          return false;
        }

        if (currentUser) {
          rememberMerchantMapping(currentUser.id, {
            merchant: item.merchant,
            categoryId: input.categoryId,
            walletId: input.walletId,
            titleOverride: input.title !== item.merchant ? input.title : undefined,
          });
        }

        await adapter.resolve(item.mergedIds);
        await refreshInbox();
        showToast(
          interpolate(t('paymentInbox.approveSuccessToast'), { title: input.title })
        );
        await refreshWallet();
        return true;
      } catch {
        showToast(t('paymentInbox.approveFailedToast'));
        return false;
      }
    },
    [adapter, currentUser, isOffline, refreshInbox, refreshWallet, showToast, t]
  );

  const settleMatchedPayment = useCallback(
    async (item: QueuedDetectedPayment, payment: UpcomingMatch['payment']): Promise<boolean> => {
      if (isOffline) {
        showToast(t('offline.readOnlyActionNotice'));
        return false;
      }

      return settle(payment, {
        onSettled: async () => {
          await adapter.resolve(item.mergedIds);
          await refreshInbox();
        },
      });
    },
    [adapter, isOffline, refreshInbox, settle, showToast, t]
  );

  const dismissItem = useCallback(
    async (item: QueuedDetectedPayment): Promise<void> => {
      await adapter.resolve(item.mergedIds);
      await refreshInbox();
      showToast(t('paymentInbox.dismissedToast'));
    },
    [adapter, refreshInbox, showToast, t]
  );

  const dismissAll = useCallback(async (): Promise<void> => {
    const ids = items.flatMap((item) => item.mergedIds);
    if (ids.length === 0) return;
    await adapter.resolve(ids);
    await refreshInbox();
    showToast(
      interpolate(t('paymentInbox.dismissedAllToast'), { count: items.length })
    );
  }, [adapter, items, refreshInbox, showToast, t]);

  const value = useMemo<PaymentInboxContextType>(
    () => ({
      rawItems,
      items,
      pendingCount: items.length,
      isOpen,
      openInbox,
      closeInbox,
      refreshInbox,
      matchesByItemId,
      approveAsExpense,
      settleMatchedPayment,
      dismissItem,
      dismissAll,
    }),
    [
      rawItems,
      items,
      isOpen,
      openInbox,
      closeInbox,
      refreshInbox,
      matchesByItemId,
      approveAsExpense,
      settleMatchedPayment,
      dismissItem,
      dismissAll,
    ]
  );

  return (
    <PaymentInboxContext.Provider value={value}>
      {children}
      <PaymentInboxSheet />
      {dispositionElement}
    </PaymentInboxContext.Provider>
  );
}

export function usePaymentInbox(): PaymentInboxContextType {
  const context = useContext(PaymentInboxContext);
  if (!context) throw new Error('usePaymentInbox must be used inside PaymentInboxProvider');
  return context;
}
