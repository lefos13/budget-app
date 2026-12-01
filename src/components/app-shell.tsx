'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { Wallet } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { isLandingView, isLegalPath, isSplashView, isPublicChromeView } from '@/lib/navigation';
import { useIsNativeShell } from '@/lib/native-bridge';
import { Sidebar } from '@/components/sidebar';
import { MonthContextBar } from '@/components/month-context-bar';
import { PublicHeader } from '@/components/public-header';
import { OfflineBanner } from '@/components/offline/offline-banner';
import { OfflineEmptyState } from '@/components/offline/offline-empty-state';
import { SoftUpdateBanner } from '@/components/native/soft-update-banner';

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { authMode, isAuthLoading, currentUser, isOfflineNoSnapshot, walletData } = useApp();
  const { t } = useTranslation();
  const isNative = useIsNativeShell();

  if (isSplashView({ pathname, authMode, isAuthLoading })) {
    return (
      <div
        role="status"
        aria-label={t('landing.splashLabel')}
        className="min-h-screen flex flex-col items-center justify-center gap-5 bg-zinc-50 dark:bg-zinc-950"
      >
        <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-600 to-sky-500 text-white flex items-center justify-center shadow-lg shadow-indigo-600/25">
          <Wallet className="w-7 h-7" />
        </div>
        <div className="w-6 h-6 border-[3px] border-indigo-600 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  /*
   * A cold launch with no network and no cached budget must show the read-only empty state — not
   * the marketing landing (auth has resolved, so this is a signed-in shell that is simply offline)
   * and not a redirect to sign in. Legal pages stay reachable without a snapshot.
   */
  if (!isAuthLoading && isOfflineNoSnapshot && !walletData && !isLegalPath(pathname)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-zinc-950 px-4 py-8">
        <OfflineEmptyState />
      </div>
    );
  }

  if (
    isLandingView({
      pathname,
      authMode,
      isAuthLoading,
      hasUser: !!currentUser,
      isNative,
    })
  ) {
    return <>{children}</>;
  }

  if (isPublicChromeView({ pathname, authMode, isAuthLoading, hasUser: !!currentUser })) {
    return (
      <div className="min-h-screen flex flex-col bg-zinc-50 dark:bg-zinc-950">
        <PublicHeader />
        <SoftUpdateBanner />
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
          {children}
        </main>
      </div>
    );
  }

  return (
    <div className="flex flex-col md:flex-row min-h-screen bg-zinc-50 dark:bg-zinc-950">
      <Sidebar />
      <div className="flex-1 min-w-0 flex flex-col">
        {/* One sticky stack: month bar, update nudge and offline banner pin together and never overlap. */}
        <div className="sticky z-30 bg-zinc-50 dark:bg-zinc-950 top-[calc(var(--app-header-h)+env(safe-area-inset-top,0px))] md:top-0">
          <MonthContextBar />
          <SoftUpdateBanner />
          <OfflineBanner />
        </div>
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 pb-[calc(var(--app-bottom-bar-h)+2rem+env(safe-area-inset-bottom,0px))] md:pb-12">
          {children}
        </main>
      </div>
    </div>
  );
}
