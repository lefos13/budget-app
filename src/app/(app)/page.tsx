'use client';

import React from 'react';
import { Layers } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { LandingPage } from '@/components/landing/landing-page';
import { isLandingView } from '@/lib/navigation';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { BudgetOverviewCard } from '@/components/budget-overview-card';
import { DueSoonCard } from '@/components/month/due-soon-card';
import { MonthCategoriesCard } from '@/components/month/month-categories-card';
import { RecentExpenseRows } from '@/components/month/recent-expense-rows';
import { MonthFirstStep } from '@/components/month/month-first-step';
import { PendingInvitesBanner } from '@/components/pending-invites-banner';
import { PendingPaymentsBanner } from '@/components/inbox/pending-payments-banner';
import { PasskeySetupPrompt } from '@/components/passkey-setup-prompt';
import { MonthlySavingsCard } from '@/components/savings/monthly-savings-card';
import { SupportStrip } from '@/components/support-strip';
import { useIsNativeShell } from '@/lib/native-bridge';

function Dashboard() {
  const {
    walletData,
    isLoading,
    setIsNewWalletOpen,
  } = useApp();
  const { t } = useTranslation();

  if (isLoading && !walletData) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4">
        <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm font-semibold text-zinc-500">{t.dashboard.loadingFinances}</p>
      </div>
    );
  }

  if (!walletData) {
    return (
      <div className="max-w-xl mx-auto space-y-6 py-12 px-4">
        <PendingInvitesBanner />
        <PasskeySetupPrompt />
        <div className="text-center py-10 px-4 rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-md">
          <div className="w-16 h-16 rounded-3xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-4 border border-indigo-200/80 dark:border-indigo-800 shadow-md">
            <Layers className="w-8 h-8" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-black text-zinc-900 dark:text-white tracking-tight">
            {t.dashboard.welcomeTitle}
          </h1>
          <p className="text-sm text-zinc-500 mt-2.5 mb-6 max-w-md mx-auto leading-relaxed">
            {t.dashboard.welcomeSubtitle}
          </p>
          <button
            type="button"
            onClick={() => setIsNewWalletOpen(true)}
            className="min-h-11 px-6 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-lg shadow-indigo-600/25 transition-all hover:scale-[1.02] active:scale-[0.98] cursor-pointer inline-flex items-center justify-center"
          >
            {t.dashboard.createFirstWallet}
          </button>
        </div>
      </div>
    );
  }

  const isSwitching = isLoading && Boolean(walletData);
  /* Nothing logged and nothing to pay yet: a brand-new shared budget gets one first step. */
  const isEmpty = walletData.recentExpenses.length === 0 && walletData.upcomingPayments.items.length === 0;

  /*
   * Month: the money summary first (headline, still to pay), then what needs doing — payments due
   * soon — then goals, categories and the last expenses. Prompts never push the figures down.
   */
  return (
    <div className={`space-y-4 sm:space-y-5 transition-opacity ${isSwitching ? 'opacity-60' : ''}`} aria-busy={isSwitching}>
      <BudgetOverviewCard />
      <PendingPaymentsBanner />

      {isEmpty ? (
        <MonthFirstStep />
      ) : (
        <>
          <DueSoonCard />
          <MonthlySavingsCard />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5 items-start">
            <MonthCategoriesCard />
            <RecentExpenseRows />
          </div>
        </>
      )}

      <PendingInvitesBanner />
      <PasskeySetupPrompt />
      <SupportStrip />
    </div>
  );
}

export default function HomePage() {
  const pathname = usePathname();
  const { authMode, isAuthLoading, currentUser } = useApp();
  const isNative = useIsNativeShell();
  if (isLandingView({ pathname, authMode, isAuthLoading, hasUser: !!currentUser, isNative })) {
    return <LandingPage />;
  }
  return <Dashboard />;
}
