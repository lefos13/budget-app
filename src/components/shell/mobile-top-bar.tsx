'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Bell, Check, ChevronDown, Globe, LogOut, Plus, Sparkles, UserRound } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { NAV_ITEMS } from '@/lib/navigation';
import { useIsNativeShell } from '@/lib/native-bridge';
import { Dialog } from '@/components/ui/dialog';
import { usePaymentsBadge } from '@/components/shell/use-payments-badge';

// Mock auth is disabled server-side in production (src/lib/session.ts), so its switch is dev-only.
const SHOW_DEV_MODE = process.env.NODE_ENV !== 'production';

const SETTINGS = NAV_ITEMS.find((i) => i.labelKey === 'settings')!;

const rowClass =
  'w-full min-h-12 px-3 rounded-xl text-left flex items-center gap-3 text-sm font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer';

function Avatar({ name, url, size }: { name?: string; url?: string | null; size: string }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" className={`${size} rounded-full object-cover shrink-0`} />;
  }
  return (
    <span className={`${size} rounded-full bg-indigo-600 text-white font-bold text-xs flex items-center justify-center shrink-0`}>
      {/* i18n-ignore: avatar fallback initial */}
      {name?.slice(0, 2).toUpperCase() || 'U'}
    </span>
  );
}

/*
 * Phone top bar: the shared budget's name (opens the budget switcher), the bell
 * (overdue and due-soon payments) and the profile button, whose sheet holds
 * Settings, Profile, language, the dev-only auth-mode switch and sign out.
 */
export function MobileTopBar() {
  const {
    currentUser,
    wallets,
    activeWalletId,
    setActiveWalletId,
    setIsNewWalletOpen,
    authMode,
    setAuthMode,
    logout,
  } = useApp();
  const { language, setLanguage, t } = useTranslation();
  const isNative = useIsNativeShell();
  const badge = usePaymentsBadge();
  const [sheet, setSheet] = useState<'budgets' | 'account' | null>(null);
  const close = () => setSheet(null);

  const activeWallet = wallets.find((w) => w.id === activeWalletId);
  const SettingsIcon = SETTINGS.icon;

  return (
    <>
      <header
        data-test="top-bar"
        className="md:hidden sticky top-0 z-40 w-full pt-[env(safe-area-inset-top,0px)] h-[calc(var(--app-header-h)+env(safe-area-inset-top,0px))] border-b border-zinc-200/80 dark:border-zinc-800/80 bg-white/90 dark:bg-zinc-950/90 backdrop-blur-md"
      >
        <div className="h-[var(--app-header-h)] pl-2 pr-1 flex items-center gap-1">
        <button
          type="button"
          onClick={() => setSheet('budgets')}
          aria-haspopup="dialog"
          aria-label={t.nav.switchBudget}
          className="min-w-0 flex-1 min-h-11 px-2 rounded-xl flex items-center gap-2 text-left hover:bg-zinc-100 dark:hover:bg-zinc-900 cursor-pointer"
        >
          <span
            className="w-2.5 h-2.5 rounded-full shrink-0"
            style={{ backgroundColor: activeWallet?.color || '#6366f1' }}
          />
          <span className="min-w-0 truncate text-base font-extrabold tracking-tight text-zinc-900 dark:text-white">
            {activeWallet?.name ?? t.brand.name}
          </span>
          <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
        </button>

        <Link
          href="/payments?view=overdue"
          aria-label={badge.ariaLabel}
          data-test="top-bar-bell"
          className="relative size-11 inline-flex items-center justify-center rounded-xl text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0"
        >
          <Bell className="w-5 h-5" />
          {badge.count > 0 && (
            <span
              className={`absolute top-1.5 right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-white ${
                badge.hasOverdue ? 'bg-rose-500' : 'bg-amber-500'
              } text-chip font-extrabold flex items-center justify-center ring-2 ring-white dark:ring-zinc-950`}
            >
              {badge.label}
            </span>
          )}
        </Link>

        <button
          type="button"
          onClick={() => setSheet('account')}
          aria-haspopup="dialog"
          aria-label={t.nav.accountMenu}
          data-test="top-bar-account"
          className="size-11 inline-flex items-center justify-center rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0 cursor-pointer"
        >
          <Avatar name={currentUser?.name} url={currentUser?.avatarUrl} size="w-8 h-8" />
        </button>
        </div>
      </header>

      {sheet === 'budgets' && (
        <Dialog onClose={close} title={t.nav.sharedBudgets} size="sm">
          <div className="space-y-1">
            {wallets.map((w) => {
              const active = w.id === activeWalletId;
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => {
                    setActiveWalletId(w.id);
                    close();
                  }}
                  className={`${rowClass} ${active ? 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300' : ''}`}
                >
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: w.color }} />
                  <span className="min-w-0 flex-1 truncate">{w.name}</span>
                  {active && <Check className="w-4 h-4 shrink-0" />}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                close();
                setIsNewWalletOpen(true);
              }}
              className={`${rowClass} text-indigo-600 dark:text-indigo-400`}
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{t.wallet.createNew}</span>
            </button>
          </div>
        </Dialog>
      )}

      {sheet === 'account' && (
        <Dialog onClose={close} title={t.nav.accountMenu} size="sm">
          {currentUser && (
            <div className="flex items-center gap-3 px-1 pb-3 mb-2 border-b border-zinc-100 dark:border-zinc-800">
              <Avatar name={currentUser.name} url={currentUser.avatarUrl} size="w-10 h-10" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-zinc-900 dark:text-white truncate">{currentUser.name}</p>
                <p className="text-meta text-zinc-400 truncate">{currentUser.email}</p>
              </div>
            </div>
          )}
          <div className="space-y-1">
            <Link href={SETTINGS.href} onClick={close} data-test="account-settings" className={rowClass}>
              <SettingsIcon className="w-5 h-5 text-zinc-400 shrink-0" />
              <span>{t.nav.settings}</span>
            </Link>
            <Link href="/profile" onClick={close} className={rowClass}>
              <UserRound className="w-5 h-5 text-zinc-400 shrink-0" />
              <span>{t.nav.profile}</span>
            </Link>

            <div className="min-h-12 px-3 flex items-center justify-between gap-3 text-sm font-semibold text-zinc-700 dark:text-zinc-200">
              <span className="flex items-center gap-3">
                <Globe className="w-5 h-5 text-zinc-400 shrink-0" />
                {t.common.language}
              </span>
              <div className="flex p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-800">
                {(['el', 'en'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setLanguage(lang)}
                    aria-pressed={language === lang}
                    className={`min-h-11 min-w-11 rounded-md text-xs font-bold uppercase cursor-pointer ${
                      language === lang
                        ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-white shadow-2xs'
                        : 'text-zinc-400'
                    }`}
                  >
                    {lang}
                  </button>
                ))}
              </div>
            </div>

            {SHOW_DEV_MODE && !isNative && (
              <button
                type="button"
                onClick={() => setAuthMode(authMode === 'mock' ? 'normal' : 'mock')}
                className={rowClass}
              >
                <Sparkles className="w-5 h-5 text-amber-500 shrink-0" />
                <span className="flex-1">{authMode === 'mock' ? t.devMode.mockMode : t.devMode.normalMode}</span>
                <span className="text-chip font-bold uppercase text-amber-700 dark:text-amber-300">{t.devMode.toggle}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                close();
                logout();
              }}
              className={`${rowClass} text-rose-600 dark:text-rose-400`}
            >
              <LogOut className="w-5 h-5 shrink-0" />
              <span>{t.actions.logout}</span>
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
