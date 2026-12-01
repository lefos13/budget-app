'use client';

import { DISABLED_MUTED } from '@/lib/disabled-styles';
import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Plus } from 'lucide-react';
import { useTranslation } from '@/context/LanguageContext';
import { MOBILE_BAR_SLOTS, isNavItemActive } from '@/lib/navigation';
import { useApp } from '@/context/AppContext';
import { usePaymentsBadge } from '@/components/shell/use-payments-badge';

/*
 * Phone bottom bar: Μήνας · Έξοδα · + · Πληρωμές · Στόχοι. Its height (plus the
 * home-indicator inset) is --app-bottom-bar-h, which AppShell reserves under the
 * content so the last row is never hidden; sheets (Dialog, z-50) sit above it.
 */
export function MobileBottomBar() {
  const pathname = usePathname();
  const { t } = useTranslation();
  const badge = usePaymentsBadge();
  const { openAddForm, isOffline } = useApp();

  return (
    <>
      <nav
        aria-label={t.nav.mobileNavigation}
        data-test="bottom-bar"
        className="md:hidden fixed bottom-0 inset-x-0 w-full z-40 bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md border-t border-zinc-200/80 dark:border-zinc-800/80 px-1 pt-1 pb-[max(0.25rem,env(safe-area-inset-bottom,0px))]"
      >
        <ul className="flex w-full min-w-0 items-stretch h-[var(--app-bottom-bar-h)]">
          {MOBILE_BAR_SLOTS.map((slot) => {
            if (slot === 'add') {
              return (
                <li key="add" className="flex-1 min-w-0 basis-0 flex items-center justify-center">
                  <button
                    type="button"
                    onClick={() => openAddForm()}
                    aria-label={t.nav.add}
                    aria-haspopup="dialog"
                    aria-disabled={isOffline || undefined}
                    title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                    data-test="bottom-bar-add"
                    className={`size-[52px] shrink-0 rounded-2xl bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white flex items-center justify-center shadow-lg shadow-indigo-600/30 transition-[transform,background-color] cursor-pointer ${DISABLED_MUTED} disabled:active:scale-100`}
                  >
                    <Plus className="w-6 h-6" strokeWidth={2.5} />
                  </button>
                </li>
              );
            }
            const Icon = slot.icon;
            const active = isNavItemActive(slot, pathname);
            const showBadge = slot.href === '/payments' && badge.count > 0;
            return (
              <li key={slot.href} className="flex-1 min-w-0 basis-0">
                <Link
                  href={slot.href}
                  aria-current={active ? 'page' : undefined}
                  className={`w-full min-w-0 h-full flex flex-col items-center justify-center gap-0.5 rounded-xl text-chip font-semibold transition-colors ${
                    active ? 'text-indigo-600 dark:text-indigo-400' : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'
                  }`}
                >
                  <span
                    className={`relative shrink-0 flex items-center justify-center w-[48px] h-[28px] rounded-full transition-colors ${
                      active ? 'bg-indigo-50 dark:bg-indigo-950/60' : ''
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    {showBadge && (
                      <span
                        aria-hidden="true"
                        className={`absolute -top-1 right-0.5 min-w-[18px] h-[18px] px-1 rounded-full text-white ${
                          badge.hasOverdue ? 'bg-rose-500' : 'bg-amber-500'
                        } text-chip leading-none font-extrabold flex items-center justify-center ring-2 ring-white dark:ring-zinc-950`}
                      >
                        {badge.label}
                      </span>
                    )}
                  </span>
                  <span className="max-w-full truncate px-0.5 leading-tight">{t.nav[slot.labelKey]}</span>
                  {/* The badge is read after the label, so the link is named by its destination first. */}
                  {showBadge && <span className="sr-only">{badge.ariaLabel}</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

    </>
  );
}
