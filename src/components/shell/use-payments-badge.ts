'use client';

import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { getPaymentsBadge } from '@/lib/upcoming-payments';

export interface PaymentsBadge {
  count: number;
  label: string;
  hasOverdue: boolean;
  ariaLabel: string;
}

/** The overdue / due-soon count shown on the bell and on the Payments destination. */
export function usePaymentsBadge(): PaymentsBadge {
  const { walletData } = useApp();
  const { t } = useTranslation();
  const badge = walletData?.upcomingPayments ? getPaymentsBadge(walletData.upcomingPayments) : null;
  const label = badge?.countLabel ?? '0';
  const hasOverdue = badge?.hasOverdue ?? false;
  return {
    count: badge?.count ?? 0,
    label,
    hasOverdue,
    ariaLabel: hasOverdue
      ? interpolate(t('alerts.badgeAriaLabelOverdue'), { count: label, overdue: badge?.overdueCount ?? 0 })
      : interpolate(t('alerts.badgeAriaLabel'), { count: label }),
  };
}
