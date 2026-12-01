'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import { isMonthScopedPath } from '@/lib/navigation';
import { MonthSwitcher } from '@/components/month-switcher';

/* The one month control (‹ month › + "back to this month"), on month-scoped routes only. */
export function MonthContextBar() {
  const pathname = usePathname();
  const { walletData } = useApp();

  if (!pathname || !isMonthScopedPath(pathname) || !walletData) {
    return null;
  }

  return (
    <div
      data-test="month-bar"
      className="sticky z-30 top-[calc(var(--app-header-h)+env(safe-area-inset-top,0px))] md:top-0 bg-zinc-50/85 dark:bg-zinc-950/85 backdrop-blur-md border-b border-zinc-200/70 dark:border-zinc-800/70"
    >
      <div className="max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-1.5 sm:py-2.5 flex items-center justify-center md:justify-start">
        <MonthSwitcher />
      </div>
    </div>
  );
}
