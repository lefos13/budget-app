'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Wallet,
  Plus,
  ChevronDown,
  PanelLeftClose,
  PanelLeftOpen,
  Check,
  LogOut,
  Globe,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { formatCurrency } from '@/lib/formatters';
import { roleLabel } from '@/lib/roles';
import { NAV_ITEMS, isAuthPath, isNavItemActive } from '@/lib/navigation';
import { AddChoiceList } from '@/components/shell/add-choices';
import { MobileTopBar } from '@/components/shell/mobile-top-bar';
import { MobileBottomBar } from '@/components/shell/mobile-bottom-bar';
import { usePaymentsBadge } from '@/components/shell/use-payments-badge';

// Mock auth is disabled server-side in production (src/lib/session.ts), so its switchers are dev-only.
const SHOW_DEV_MODE = process.env.NODE_ENV !== 'production';

function subscribeSidebar(callback: () => void) {
  window.addEventListener('storage', callback);
  return () => window.removeEventListener('storage', callback);
}

function getSidebarSnapshot(): boolean {
  if (typeof window === 'undefined') return false;
  return localStorage.getItem('aura_sidebar_collapsed') === 'true';
}

function getSidebarServerSnapshot(): boolean {
  return false;
}

/*
 * The app chrome around every signed-in page: phone top and bottom bars, and the
 * desktop sidebar (the same five destinations from NAV_ITEMS, plus the add button).
 */
export function Sidebar() {
  const pathname = usePathname();
  const {
    currentUser,
    users,
    setCurrentUser,
    wallets,
    activeWalletId,
    setActiveWalletId,
    walletData,
    authMode,
    setAuthMode,
    logout,
    setIsNewWalletOpen,
  } = useApp();

  const { language, setLanguage, t } = useTranslation();
  const badge = usePaymentsBadge();

  const storeCollapsed = React.useSyncExternalStore(
    subscribeSidebar,
    getSidebarSnapshot,
    getSidebarServerSnapshot
  );
  const [activeCollapsed, setActiveCollapsed] = useState<boolean | null>(null);
  const isCollapsed = activeCollapsed ?? storeCollapsed;

  const [isWalletDropdownOpen, setIsWalletDropdownOpen] = useState(false);
  const [isUserDropdownOpen, setIsUserDropdownOpen] = useState(false);
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsWalletDropdownOpen(false);
        setIsUserDropdownOpen(false);
        setIsAddMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const toggleCollapse = () => {
    const next = !isCollapsed;
    setActiveCollapsed(next);
    if (typeof window !== 'undefined') {
      localStorage.setItem('aura_sidebar_collapsed', String(next));
      window.dispatchEvent(new Event('storage'));
    }
    setIsWalletDropdownOpen(false);
    setIsUserDropdownOpen(false);
    setIsAddMenuOpen(false);
  };

  // Hide the chrome on authentication pages (landing/splash views never mount it: see AppShell)
  if (isAuthPath(pathname)) {
    return null;
  }

  const activeWallet = wallets.find((w) => w.id === activeWalletId);
  const freeToSpend = walletData?.metrics?.summary?.freeToSpend ?? activeWallet?.monthlyBudget ?? 0;
  const isForecast = walletData?.metrics?.summary?.isForecast ?? false;

  return (
    <>
      <MobileTopBar />
      <aside
        aria-label={t.nav.mainSidebar}
        className={`hidden md:flex flex-col shrink-0 h-screen sticky top-0 z-30 border-r border-zinc-200/80 dark:border-zinc-800/80 bg-white/90 dark:bg-zinc-950/90 backdrop-blur-xl transition-all duration-300 ease-in-out ${
          isCollapsed ? 'w-20' : 'w-64'
        }`}
      >
        {/* Top: Brand Header & Collapse Toggle */}
        <div className="h-16 px-4 flex items-center justify-between border-b border-zinc-200/70 dark:border-zinc-800/70 shrink-0">
          {!isCollapsed ? (
            <div className="flex items-center justify-between w-full">
              <Link href="/" className="flex items-center gap-2.5 font-bold tracking-tight text-zinc-900 dark:text-white group">
                <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-sky-400 flex items-center justify-center text-white shadow-md shadow-indigo-500/20 group-hover:scale-105 transition-transform">
                  <Wallet className="w-4 h-4" />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-base font-extrabold tracking-tight bg-gradient-to-r from-zinc-900 via-zinc-800 to-zinc-600 dark:from-white dark:via-zinc-200 dark:to-zinc-400 bg-clip-text text-transparent">
                    Aura
                  </span>
                  <span className="text-chip font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 border border-indigo-200/80 dark:border-indigo-800/60">
                    {t.brand.badge}
                  </span>
                </div>
              </Link>

              <button
                type="button"
                onClick={toggleCollapse}
                title={t.common.collapse}
                aria-label={t.common.collapse}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center w-full gap-2">
              <button
                type="button"
                onClick={toggleCollapse}
                title={t.common.expand}
                aria-label={t.common.expand}
                className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:text-indigo-600 dark:hover:text-indigo-400 flex items-center justify-center transition-colors cursor-pointer"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Top Controls (Wallet Switcher & Quick Add) - Non-scrolling to prevent dropdown clipping */}
        <div className="px-3 pt-4 space-y-4 shrink-0">
          {/* Active Wallet Switcher */}
          {!isCollapsed ? (
            <div className="relative">
              <label className="text-chip font-bold uppercase tracking-wider text-zinc-400 block px-1 mb-1">
                {t.wallet.selectWallet}
              </label>
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={isWalletDropdownOpen}
                onClick={() => {
                  setIsWalletDropdownOpen(!isWalletDropdownOpen);
                  setIsUserDropdownOpen(false);
                  setIsAddMenuOpen(false);
                }}
                className="w-full text-left p-2.5 rounded-2xl border border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700 bg-zinc-50/80 dark:bg-zinc-900/80 transition-all shadow-2xs cursor-pointer"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0 shadow-xs"
                      style={{ backgroundColor: activeWallet?.color || '#6366f1' }}
                    />
                    <span className="text-xs font-bold text-zinc-900 dark:text-white truncate">
                      {activeWallet ? activeWallet.name : t.wallet.selectWallet}
                    </span>
                  </div>
                  <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0 ml-1" />
                </div>
                {activeWallet && (
                  <div data-test="wallet-switcher-figure" className="mt-1.5 min-w-0">
                    <p className="text-chip font-semibold text-zinc-500 dark:text-zinc-400">{t.budget.headline}</p>
                    <p className="flex flex-wrap items-center gap-x-1.5">
                      <span
                        className={`text-sm font-black tabular-nums ${
                          freeToSpend < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-zinc-900 dark:text-white'
                        }`}
                      >
                        {formatCurrency(freeToSpend, activeWallet.currency)}
                      </span>
                      {isForecast && (
                        <span className="px-1.5 rounded-full bg-sky-50 dark:bg-sky-950/60 text-chip font-bold text-sky-700 dark:text-sky-300 uppercase tracking-wider">
                          {t.budget.forecast}
                        </span>
                      )}
                    </p>
                  </div>
                )}
              </button>

              {/* Wallet Dropdown Menu */}
              {isWalletDropdownOpen && (
                <>
                  <div className="fixed inset-0 z-20" onClick={() => setIsWalletDropdownOpen(false)} />
                  <div className="absolute left-0 mt-2 w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xl z-30 py-2 animate-in fade-in zoom-in-95">
                    <div className="px-3.5 py-1 text-chip font-bold uppercase tracking-wider text-zinc-400 flex items-center justify-between">
                      <span>{t.wallet.yourWallets}</span>
                      <span>{wallets.length}</span>
                    </div>
                    <div className="max-h-[min(13rem,calc(100vh-16rem))] overflow-y-auto py-1">
                      {wallets.map((w) => (
                        <button
                          key={w.id}
                          type="button"
                          onClick={() => {
                            setActiveWalletId(w.id);
                            setIsWalletDropdownOpen(false);
                          }}
                          className={`w-full text-left px-3.5 py-2 flex items-center justify-between hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors cursor-pointer ${
                            w.id === activeWalletId
                              ? 'bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-400 font-semibold'
                              : 'text-zinc-700 dark:text-zinc-300'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: w.color }} />
                            <div className="min-w-0 truncate">
                              <p className="text-xs font-semibold truncate leading-tight">{w.name}</p>
                              <p className="text-meta text-zinc-400 truncate">{roleLabel(t, w.userRole)}</p>
                            </div>
                          </div>
                          {w.id === activeWalletId && <Check className="w-3.5 h-3.5 shrink-0 ml-1 text-indigo-600" />}
                        </button>
                      ))}
                    </div>
                    <div className="my-1 border-t border-zinc-100 dark:border-zinc-800" />
                    <button
                      type="button"
                      onClick={() => {
                        setIsWalletDropdownOpen(false);
                        setIsNewWalletOpen(true);
                      }}
                      className="w-full text-left px-3.5 py-1.5 text-xs text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/30 flex items-center gap-1.5 font-semibold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{t.wallet.createNew}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          ) : (
            // Collapsed: Dot indicator with tooltip
            <div className="flex justify-center">
              <button
                type="button"
                onClick={toggleCollapse}
                title={interpolate(t('wallet.activeWalletTooltip'), {
                  name: activeWallet?.name || t.common.none,
                })}
                className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-900 flex items-center justify-center transition-transform hover:scale-105"
              >
                <span
                  className="w-3.5 h-3.5 rounded-full shadow-xs ring-2 ring-white dark:ring-zinc-950"
                  style={{ backgroundColor: activeWallet?.color || '#6366f1' }}
                />
              </button>
            </div>
          )}

          {/* Add button: today's add choices until the unified add form lands */}
          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={isAddMenuOpen}
              aria-label={t.nav.add}
              title={isCollapsed ? t.nav.add : undefined}
              data-test="sidebar-add"
              onClick={() => {
                setIsAddMenuOpen(!isAddMenuOpen);
                setIsWalletDropdownOpen(false);
                setIsUserDropdownOpen(false);
              }}
              className={`flex items-center justify-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-md shadow-indigo-600/20 transition-colors cursor-pointer ${
                isCollapsed ? 'w-11 h-11 mx-auto' : 'w-full min-h-10 py-2 px-3'
              }`}
            >
              <Plus className={isCollapsed ? 'w-5 h-5' : 'w-4 h-4'} />
              {!isCollapsed && <span>{t.actions.add}</span>}
            </button>
            {isAddMenuOpen && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setIsAddMenuOpen(false)} />
                <div
                  role="menu"
                  className={`absolute mt-2 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xl z-30 animate-in fade-in zoom-in-95 ${
                    isCollapsed ? 'left-full top-0 ml-2 mt-0 w-64' : 'left-0 w-full'
                  }`}
                >
                  <AddChoiceList compact onPick={() => setIsAddMenuOpen(false)} />
                </div>
              </>
            )}
          </div>
        </div>

        {/* Scrollable Middle Container */}
        <div className="flex-1 overflow-y-auto px-3 py-4">
          <nav aria-label={t.nav.navigation} className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = isNavItemActive(item, pathname);
              const label = t.nav[item.labelKey];
              const showBadge = item.href === '/payments' && badge.count > 0;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={isCollapsed ? label : undefined}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex items-center gap-3 px-3 min-h-10 rounded-xl text-sm font-semibold transition-colors relative ${
                    isCollapsed ? 'justify-center px-0' : ''
                  } ${
                    isActive
                      ? 'bg-zinc-100 dark:bg-zinc-800/90 text-zinc-900 dark:text-white shadow-2xs font-bold'
                      : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-50 dark:hover:bg-zinc-900/60'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-zinc-400'}`}
                  />
                  {!isCollapsed && <span className="flex-1 truncate">{label}</span>}
                  {showBadge && !isCollapsed && (
                    <span
                      aria-label={badge.ariaLabel}
                      className={`px-1.5 py-0.5 text-chip font-black rounded-full text-white ${
                        badge.hasOverdue ? 'bg-rose-500' : 'bg-amber-500'
                      }`}
                    >
                      {badge.label}
                    </span>
                  )}
                  {showBadge && isCollapsed && (
                    <span
                      aria-label={badge.ariaLabel}
                      className={`absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full ${
                        badge.hasOverdue ? 'bg-rose-500' : 'bg-amber-500'
                      } ring-2 ring-white dark:ring-zinc-950`}
                    />
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Bottom Section: Dev Mode Indicator & Toggle, Language Switcher, Profile */}
        <div className="p-3 border-t border-zinc-200/70 dark:border-zinc-800/70 shrink-0 space-y-2">
          {/* Dev Mode Switcher */}
          {SHOW_DEV_MODE && (!isCollapsed ? (
            <div className="p-2 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800">
              <div className="flex items-center justify-between mb-1.5">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      authMode === 'mock' ? 'bg-amber-500 animate-pulse' : 'bg-emerald-500'
                    }`}
                  />
                  <span className="text-meta font-bold text-zinc-800 dark:text-zinc-200">
                    {authMode === 'mock' ? t.devMode.mockMode : t.devMode.normalMode}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setAuthMode(authMode === 'mock' ? 'normal' : 'mock')}
                  className="text-chip font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  {t.devMode.toggle}
                </button>
              </div>

              {/* In Mock Mode: Quick simulated user switch button */}
              {authMode === 'mock' && (
                <div className="relative mt-1 pt-1 border-t border-zinc-200/60 dark:border-zinc-800/60">
                  <button
                    type="button"
                    onClick={() => setIsUserDropdownOpen(!isUserDropdownOpen)}
                    className="w-full flex items-center justify-between text-meta text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200 cursor-pointer"
                  >
                    <span className="flex items-center gap-1">
                      <UserCheck className="w-3 h-3 text-amber-500" />
                      <span>{t.devMode.switchUser}</span>
                    </span>
                    <ChevronDown className="w-3 h-3" />
                  </button>

                  {isUserDropdownOpen && (
                    <>
                      <div className="fixed inset-0 z-20" onClick={() => setIsUserDropdownOpen(false)} />
                      <div className="absolute left-0 bottom-full mb-2 w-56 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-xl z-30 py-1.5 animate-in fade-in zoom-in-95">
                        <div className="px-3 py-1 text-chip font-bold uppercase tracking-wider text-zinc-400">
                          {t.devMode.title}
                        </div>
                        <div className="max-h-48 overflow-y-auto py-1">
                          {users.map((u) => (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => {
                                setCurrentUser(u);
                                setIsUserDropdownOpen(false);
                              }}
                              className={`w-full text-left px-3 py-1.5 flex items-center justify-between text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800 ${
                                u.id === currentUser?.id
                                  ? 'bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-600 font-semibold'
                                  : 'text-zinc-700 dark:text-zinc-300'
                              }`}
                            >
                              <span className="truncate">{u.name}</span>
                              {u.id === currentUser?.id && <Check className="w-3.5 h-3.5" />}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setAuthMode(authMode === 'mock' ? 'normal' : 'mock')}
                title={interpolate(t('devMode.tooltip'), {
                  mode: authMode === 'mock' ? t.devMode.mockMode : t.devMode.normalMode,
                })}
                className="w-9 h-9 rounded-xl bg-zinc-100 dark:bg-zinc-900 flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:text-amber-500 cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-amber-500" />
              </button>
            </div>
          ))}

          {/* Language Switcher */}
          {!isCollapsed ? (
            <div className="flex items-center justify-between px-1 text-xs">
              <span className="text-meta font-medium text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <Globe className="w-3.5 h-3.5" />
                <span>{t.common.language}</span>
              </span>
              <div className="flex items-center p-0.5 rounded-lg bg-zinc-100 dark:bg-zinc-800">
                <button
                  type="button"
                  onClick={() => setLanguage('en')}
                  className={`px-1.5 py-0.5 rounded text-chip font-bold transition-all cursor-pointer ${
                    language === 'en'
                      ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-white shadow-2xs'
                      : 'text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200'
                  }`}
                >
                  EN
                </button>
                <button
                  type="button"
                  onClick={() => setLanguage('el')}
                  className={`px-1.5 py-0.5 rounded text-chip font-bold transition-all cursor-pointer ${
                    language === 'el'
                      ? 'bg-white dark:bg-zinc-700 text-zinc-900 dark:text-white shadow-2xs'
                      : 'text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200'
                  }`}
                >
                  EL
                </button>
              </div>
            </div>
          ) : (
            <div className="flex justify-center">
              <button
                type="button"
                onClick={() => setLanguage(language === 'en' ? 'el' : 'en')}
                title={interpolate(t('nav.languageTooltip'), {
                  lang: language.toUpperCase(),
                })}
                className="text-chip font-black uppercase w-9 h-7 rounded-lg bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 flex items-center justify-center hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
              >
                {language.toUpperCase()}
              </button>
            </div>
          )}

          {/* User Profile Card & Logout */}
          {!isCollapsed ? (
            <div className="pt-1">
              <div className={`p-2 rounded-xl bg-zinc-100/80 dark:bg-zinc-900/90 flex items-center justify-between transition-all ${
                pathname === '/profile' ? 'ring-2 ring-indigo-500/50 bg-indigo-50/50 dark:bg-indigo-950/30' : ''
              }`}>
                <Link
                  href="/profile"
                  title={t.profile.openProfile}
                  className="flex items-center gap-2 min-w-0 flex-1 hover:opacity-80 transition-opacity rounded-lg"
                >
                  {currentUser?.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={currentUser.avatarUrl}
                      alt={currentUser.name}
                      className="w-7 h-7 rounded-full object-cover shrink-0 ring-1 ring-zinc-300 dark:ring-zinc-700"
                    />
                  ) : (
                    <div className="w-7 h-7 rounded-full bg-indigo-600 text-white font-bold text-chip flex items-center justify-center shrink-0">
                      {/* i18n-ignore: avatar fallback initial */}
                      {currentUser?.name?.slice(0, 2).toUpperCase() || 'U'}
                    </div>
                  )}
                  <div className="truncate">
                    <p className="text-xs font-bold text-zinc-900 dark:text-white truncate leading-tight">
                      {currentUser?.name || t.common.guestUser}
                    </p>
                    <p className="text-meta text-zinc-400 truncate leading-tight">
                      {currentUser?.email || t.auth.signInToSync}
                    </p>
                  </div>
                </Link>

                <button
                  type="button"
                  onClick={() => logout()}
                  title={t.actions.logout}
                  aria-label={t.actions.logout}
                  className="p-1.5 rounded-lg text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer shrink-0 ml-1"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1.5">
              <Link
                href="/profile"
                title={t.profile.openProfile}
                className={`w-9 h-9 rounded-xl flex items-center justify-center hover:ring-2 hover:ring-indigo-500/50 transition-all cursor-pointer ${
                  pathname === '/profile' ? 'ring-2 ring-indigo-500 bg-indigo-50 dark:bg-indigo-950/40' : ''
                }`}
              >
                {currentUser?.avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={currentUser.avatarUrl}
                    alt={currentUser.name}
                    className="w-7 h-7 rounded-full object-cover"
                  />
                ) : (
                  <div className="w-7 h-7 rounded-full bg-indigo-600 text-white font-bold text-chip flex items-center justify-center">
                    {/* i18n-ignore: avatar fallback initial */}
                    {currentUser?.name?.slice(0, 2).toUpperCase() || 'U'}
                  </div>
                )}
              </Link>
              <button
                type="button"
                onClick={() => logout()}
                title={t.actions.logout}
                aria-label={t.actions.logout}
                className="w-9 h-7 rounded-lg flex items-center justify-center text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </aside>

      <MobileBottomBar />
    </>
  );
}
