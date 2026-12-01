'use client';

import React, { useState } from 'react';
import {
  Wallet as WalletIcon,
  UserPlus,
  Shield,
  Clock,
  Check,
  Copy,
  Plus,
  Download,
  Upload,
  Tag,
  Pencil,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import { interpolate } from '@/lib/i18n/translator';
import { renderActivityDetails } from '@/lib/activity-log';
import { roleBadgeClass, roleLabel } from '@/lib/roles';
import { useApp, CategoryWithSpent } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { userTodayCalendarDateKey } from '@/lib/calendar-date';
import { formatCurrency, formatDate } from '@/lib/formatters';
import { ImportWalletModal } from '@/components/modals/import-wallet-modal';
import { PendingInvitesBanner } from '@/components/pending-invites-banner';
import { CategoryModal } from '@/components/modals/category-modal';
import { getCategoryIcon } from '@/lib/category-icons';
import { IconButton } from '@/components/ui/item-row';
import { CardHeader } from '@/components/ui/card-header';
import { apiFetch } from '@/lib/api-client';

const SECTIONS = ['budget', 'members', 'categories', 'data', 'activity'] as const;
type SettingsSection = (typeof SECTIONS)[number];
const SECTION_LABEL: Record<SettingsSection, string> = {
  budget: 'wallet.sectionBudget',
  members: 'wallet.sectionMembers',
  categories: 'wallet.sectionCategories',
  data: 'wallet.sectionData',
  activity: 'wallet.sectionActivity',
};

export default function WalletPage() {
  const {
    walletData,
    currentUser,
    activeWalletId,
    isLoading,
    refreshWallet,
    showToast,
    setIsInviteOpen,
    setIsNewWalletOpen,
    isOffline,
  } = useApp();
  const { t, dateLocale } = useTranslation();

  const [name, setName] = useState('');
  const [budget, setBudget] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [isUpdating, setIsUpdating] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<CategoryWithSpent | null>(null);
  const [deletingCategoryId, setDeletingCategoryId] = useState<string | null>(null);
  const [isDeletingCategory, setIsDeletingCategory] = useState(false);
  const [section, setSection] = useState<SettingsSection>('budget');

  /* The section lives in the URL hash so a link such as /wallet#categories opens it directly. */
  React.useEffect(() => {
    const fromHash = () => {
      const id = window.location.hash.slice(1);
      if ((SECTIONS as readonly string[]).includes(id)) setSection(id as SettingsSection);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, []);

  React.useEffect(() => {
    document.getElementById(`settings-tab-${section}`)?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
  }, [section]);

  // Sync state with walletData
  React.useEffect(() => {
    if (!walletData) return;
    const timer = setTimeout(() => {
      setName(walletData.wallet.name);
      setBudget(String(walletData.wallet.monthlyBudget));
      setCurrency(walletData.wallet.currency);
    }, 0);
    return () => clearTimeout(timer);
  }, [walletData]);

  if (isLoading && !walletData) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4">
        <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm font-semibold text-zinc-500">{t('common.loading')}</p>
      </div>
    );
  }

  if (!walletData) {
    return (
      <div className="max-w-xl mx-auto space-y-6 py-12 px-4">
        <PendingInvitesBanner />
        <div className="text-center py-12 px-4 rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 shadow-md">
          <div className="w-16 h-16 rounded-3xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-4 border border-indigo-200/80 dark:border-indigo-800 shadow-md">
            <WalletIcon className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-black text-zinc-900 dark:text-white">{t('wallet.noWalletSelected')}</h1>
          <p className="text-sm text-zinc-500 mt-2 mb-6">
            {t('wallet.noWalletDesc')}
          </p>
          <button
            type="button"
            onClick={() => setIsNewWalletOpen(true)}
            className="min-h-11 px-6 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-md transition-all cursor-pointer"
          >
            {t('nav.createNewWallet')}
          </button>
        </div>
      </div>
    );
  }

  const isOwner = walletData.userRole === 'OWNER';
  const currentInvite = walletData.wallet.invites?.[0];
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const inviteCode = currentInvite?.code || 'SHARE-2026';
  const inviteUrl = `${origin}/invite/${inviteCode}`;

  const handleCopy = (code: string, url: string) => {
    navigator.clipboard.writeText(url);
    setCopiedCode(code);
    showToast(t('toasts.inviteCopied'));
    setTimeout(() => setCopiedCode(null), 2500);
  };

  const handleUpdateWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !budget) return;

    try {
      setIsUpdating(true);
      const res = await apiFetch(`/api/wallets/${activeWalletId}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(currentUser ? { 'x-user-id': currentUser.id } : {}),
        },
        body: JSON.stringify({
          name: name.trim(),
          monthlyBudget: parseFloat(budget),
          currency,
        }),
      });

      if (res.ok) {
        showToast(t('toasts.walletUpdated'));
        await refreshWallet();
      }
    } catch (err) {
      console.error('Failed to update wallet:', err);
    } finally {
      setIsUpdating(false);
    }
  };

  const handleExportWallet = async () => {
    if (!activeWalletId || !walletData) return;
    try {
      setIsExporting(true);
      showToast(t('toasts.exportStarted'));
      const res = await apiFetch(`/api/wallets/${activeWalletId}/export`, {
        headers: currentUser ? { 'x-user-id': currentUser.id } : {},
      });
      if (!res.ok) throw new Error('Failed to export');
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const dateStr = userTodayCalendarDateKey();
      const cleanName = walletData.wallet.name.toLowerCase().replace(/[^a-z0-9]/g, '-');
      a.download = `aura-wallet-${cleanName}-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
    } catch (err) {
      console.error('Export failed:', err);
      showToast(t('wallet.exportFailed'));
    } finally {
      setIsExporting(false);
    }
  };

  const handleDeleteCategory = async (categoryId: string) => {
    if (!activeWalletId) return;
    try {
      setIsDeletingCategory(true);
      const res = await apiFetch(`/api/wallets/${activeWalletId}/categories/${categoryId}`, {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          ...(currentUser ? { 'x-user-id': currentUser.id } : {}),
        },
        credentials: 'include',
      });
      if (res.ok) {
        showToast(t('categories.deletedToast'));
        setDeletingCategoryId(null);
        await refreshWallet();
      } else {
        showToast(t('categories.errorGeneric'));
      }
    } catch (err) {
      console.error('Failed to delete category:', err);
      showToast(t('categories.errorGeneric'));
    } finally {
      setIsDeletingCategory(false);
    }
  };


  const membersCount = walletData.wallet.members?.length || 1;
  const totalCategoryLimits = (walletData.categories || []).reduce(
    (acc, c) => acc + (c.monthlyLimit || 0),
    0
  );
  const isLimitsOverBudget = totalCategoryLimits > (walletData.wallet.monthlyBudget || 0);

  const selectSection = (id: SettingsSection) => {
    setSection(id);
    window.history.replaceState(null, '', `#${id}`);
  };

  const card = 'rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 p-4 sm:p-6 shadow-sm';
  const field =
    'w-full min-h-11 px-3.5 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/50 text-sm text-zinc-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500 transition-all disabled:opacity-60 disabled:cursor-not-allowed';
  const secondaryButton =
    'min-h-11 px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 active:scale-[0.98] text-zinc-800 dark:text-zinc-200 text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer';
  const primaryButton =
    'min-h-11 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 active:scale-[0.98] text-white text-xs font-bold shadow-xs transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50';

  return (
    <div className="space-y-5 max-w-3xl mx-auto" data-test="settings">
      <PendingInvitesBanner />

      {/* Title: which shared budget these settings belong to, and the reader's role in it */}
      <header className="flex items-center gap-3.5 min-w-0">
        <div
          className="w-12 h-12 rounded-2xl flex items-center justify-center text-white shadow-xs shrink-0"
          style={{ backgroundColor: walletData.wallet.color }}
        >
          <WalletIcon className="w-6 h-6" />
        </div>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-white tracking-tight">
            {t('wallet.title')}
          </h1>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
            <span className="break-words min-w-0">{walletData.wallet.name}</span>
            <span
              data-test="settings-role"
              className={`font-bold px-2 py-0.5 rounded-full border text-chip ${roleBadgeClass(walletData.userRole)}`}
            >
              {roleLabel(t, walletData.userRole)}
            </span>
          </p>
        </div>
      </header>

      {/* Sections: one at a time, in a single horizontally scrollable chip row like Payments */}
      <div
        role="tablist"
        aria-label={t('wallet.sectionsLabel')}
        className="-mx-4 px-4 sm:mx-0 sm:px-0 flex flex-nowrap gap-1.5 sm:gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {SECTIONS.map((id) => {
          const active = section === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`settings-tab-${id}`}
              aria-selected={active}
              aria-controls={`settings-panel-${id}`}
              data-test={`settings-tab-${id}`}
              onClick={() => selectSection(id)}
              className={`min-h-11 shrink-0 whitespace-nowrap inline-flex items-center px-3.5 rounded-full border text-sm font-semibold cursor-pointer ${
                active
                  ? 'bg-zinc-900 border-zinc-900 text-white dark:bg-white dark:border-white dark:text-zinc-900'
                  : 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800'
              }`}
            >
              {t(SECTION_LABEL[id])}
            </button>
          );
        })}
      </div>

      <section
        role="tabpanel"
        id={`settings-panel-${section}`}
        aria-labelledby={`settings-tab-${section}`}
        data-test={`settings-section-${section}`}
      >
        {section === 'budget' && (
          <div className={card}>
            <CardHeader
              className="pb-4 border-b border-zinc-100 dark:border-zinc-800"
              title={t('wallet.settingsTitle')}
              description={t('wallet.settingsSubtitle')}
            />

            {!isOwner && (
              <div className="mt-4 p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300">
                {t('wallet.permissionNotice')}
              </div>
            )}

            <form onSubmit={handleUpdateWallet} className="mt-4 space-y-4">
              <div>
                <label htmlFor="settings-name" className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  {t('wallet.walletNameLabel')}
                </label>
                <input
                  id="settings-name"
                  type="text"
                  required
                  disabled={isUpdating || !isOwner || isOffline}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className={field}
                />
              </div>

              <div>
                <label htmlFor="settings-budget" className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  {t('wallet.monthlyBudgetLabel')} ({currency})
                </label>
                <input
                  id="settings-budget"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  required
                  disabled={isUpdating || !isOwner || isOffline}
                  value={budget}
                  onChange={(e) => setBudget(e.target.value)}
                  className={`${field} font-bold tabular-nums`}
                />
                <p className="text-meta text-zinc-400 mt-1 tabular-nums">
                  {t('wallet.targetPreview')}: {budget ? formatCurrency(parseFloat(budget) || 0, currency) : '—'}
                </p>
                <p className="text-meta text-zinc-400 mt-0.5">{t('wallet.monthlyBudgetHint')}</p>
              </div>

              <div>
                <label htmlFor="settings-currency" className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">
                  {t('wallet.currencyLabel')}
                </label>
                <select
                  id="settings-currency"
                  value={currency}
                  disabled={isUpdating || !isOwner || isOffline}
                  onChange={(e) => setCurrency(e.target.value)}
                  className={field}
                >
                  <option value="EUR">{t('currencies.EUR')}</option>
                  <option value="USD">{t('currencies.USD')}</option>
                  <option value="GBP">{t('currencies.GBP')}</option>
                  <option value="CHF">{t('currencies.CHF')}</option>
                </select>
              </div>

              <div className="pt-2 flex flex-col sm:flex-row gap-2">
                {isOwner && (
                  <button
                    type="submit"
                    disabled={isUpdating || isOffline}
                    title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                    data-test="settings-save"
                    className="min-h-11 px-5 py-2.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 dark:bg-white dark:hover:bg-zinc-100 text-white dark:text-zinc-900 text-xs font-bold shadow-xs transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {isUpdating ? t('common.saving') : t('common.saveChanges')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsNewWalletOpen(true)}
                  disabled={isOffline}
                  title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                  className={`${secondaryButton} disabled:opacity-50 disabled:cursor-not-allowed`}
                >
                  <Plus className="w-4 h-4" />
                  <span>{t('nav.createNewWallet')}</span>
                </button>
              </div>
            </form>
          </div>
        )}

        {section === 'members' && (
          <div className="space-y-5">
            <div className={card}>
              <CardHeader
                className="pb-4 border-b border-zinc-100 dark:border-zinc-800"
                title={t('wallet.membersTitle')}
                description={interpolate(
                  t(membersCount === 1 ? 'budget.membersCountOne' : 'budget.membersCountMany'),
                  { count: membersCount }
                )}
                actions={
                  <button
                    type="button"
                    data-test="settings-invite"
                    onClick={() => setIsInviteOpen(true)}
                    disabled={isOffline}
                    title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                    className={`${primaryButton} disabled:opacity-50 disabled:cursor-not-allowed`}
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>{t('wallet.inviteSomeone')}</span>
                  </button>
                }
              />

              <ul className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800/80" data-test="settings-members">
                {walletData.wallet.members?.map((m) => (
                  <li key={m.id} className="py-3.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                    <div className="flex items-center gap-3 min-w-0 flex-1 basis-48">
                      {m.user?.avatarUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={m.user.avatarUrl}
                          alt={m.user.name}
                          className="w-10 h-10 rounded-full object-cover ring-2 ring-zinc-200 dark:ring-zinc-800 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-full bg-zinc-200 dark:bg-zinc-800 flex items-center justify-center font-bold text-sm text-zinc-700 dark:text-zinc-200 shrink-0">
                          {m.user?.name?.slice(0, 1)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-bold text-zinc-900 dark:text-white break-words">{m.user?.name}</p>
                          {m.user?.id === currentUser?.id && (
                            <span className="text-chip font-bold px-1.5 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border border-indigo-200/60 dark:border-indigo-800/60">
                              {t('common.you')}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-zinc-400 break-all">{m.user?.email}</p>
                      </div>
                    </div>
                    <span
                      data-test="member-role"
                      className={`text-xs font-bold px-2.5 py-1 rounded-xl border flex items-center gap-1 shrink-0 ${roleBadgeClass(m.role)}`}
                    >
                      <Shield className="w-3 h-3" />
                      <span>{roleLabel(t, m.role)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className={card}>
              <CardHeader
                className="pb-4 border-b border-zinc-100 dark:border-zinc-800"
                title={t('wallet.activeInviteLink')}
                description={t('wallet.activeInviteSubtitle')}
              />
              <p className="text-xs text-zinc-500 mt-3 mb-4 leading-relaxed">{t('wallet.activeInviteDescription')}</p>
              <div className="flex flex-col sm:flex-row items-stretch gap-2">
                <input
                  type="text"
                  readOnly
                  aria-label={t('wallet.activeInviteLink')}
                  data-test="invite-link"
                  value={inviteUrl}
                  className="w-full min-w-0 sm:flex-1 min-h-11 px-3.5 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/50 text-xs font-mono text-zinc-800 dark:text-zinc-200 select-all focus:outline-hidden"
                />
                <button
                  type="button"
                  data-test="invite-copy"
                  onClick={() => handleCopy(inviteCode, inviteUrl)}
                  className={`min-h-11 px-4 py-2.5 rounded-xl flex items-center justify-center gap-1.5 text-xs font-bold transition-all shrink-0 cursor-pointer ${
                    copiedCode === inviteCode
                      ? 'bg-emerald-600 text-white'
                      : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-xs'
                  }`}
                >
                  {copiedCode === inviteCode ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedCode === inviteCode ? t('common.copied') : t('common.copyLink')}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {section === 'categories' && (
          <div className={card} data-test="settings-categories">
            <CardHeader
              className="pb-4 border-b border-zinc-100 dark:border-zinc-800"
              title={t('categories.title')}
              description={t('categories.subtitle')}
              actions={
                isOwner ? (
                  <button
                    type="button"
                    data-test="category-add"
                    onClick={() => {
                      setSelectedCategory(null);
                      setIsCategoryModalOpen(true);
                    }}
                    disabled={isOffline}
                    title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                    className={`${primaryButton} disabled:opacity-50 disabled:cursor-not-allowed`}
                  >
                    <Plus className="w-4 h-4" />
                    <span>{t('categories.add')}</span>
                  </button>
                ) : undefined
              }
            />

            {!isOwner && (
              <div className="mt-4 p-3 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300">
                {t('categories.ownerOnlyNote')}
              </div>
            )}

            <div className="mt-4 space-y-3">
              {!walletData.categories || walletData.categories.length === 0 ? (
                <div className="py-8 text-center">
                  <Tag className="w-6 h-6 mx-auto text-zinc-300 dark:text-zinc-600 mb-2" />
                  <p className="text-xs text-zinc-500">{t('categories.emptyState')}</p>
                </div>
              ) : (
                <ul className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                  {walletData.categories.map((cat) => {
                    const Icon = getCategoryIcon(cat.icon);
                    const limit = cat.monthlyLimit;
                    const hasLimit = limit !== null && limit > 0;
                    const spent = cat.spent || 0;
                    const percentage = hasLimit ? Math.round((spent / limit) * 100) : 0;
                    const isWarning = hasLimit && percentage >= 85 && percentage <= 100;
                    const isExceeded = hasLimit && spent > limit;

                    return (
                      <li key={cat.id} data-test="category-row" className="py-3.5 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1 basis-48">
                            <div
                              className="w-8 h-8 rounded-xl flex items-center justify-center text-white shadow-xs shrink-0"
                              style={{ backgroundColor: cat.color }}
                            >
                              <Icon className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-zinc-900 dark:text-white break-words">{cat.name}</p>
                              <p className="text-xs text-zinc-400 tabular-nums">
                                {formatCurrency(spent, currency)}
                                {' · '}
                                {hasLimit ? formatCurrency(limit, currency) : t('categories.noLimit')}
                              </p>
                            </div>
                          </div>

                          {isOwner && (
                            <div className="flex items-center gap-1 shrink-0 ml-auto">
                              <IconButton
                                icon={Pencil}
                                onClick={() => {
                                  setSelectedCategory(cat);
                                  setIsCategoryModalOpen(true);
                                }}
                                disabled={isOffline}
                                title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                                aria-label={`${t('categories.edit')}: ${cat.name}`}
                              />
                              <IconButton
                                icon={Trash2}
                                tone="rose"
                                onClick={() => setDeletingCategoryId(deletingCategoryId === cat.id ? null : cat.id)}
                                disabled={isOffline}
                                title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                                aria-label={`${t('categories.delete')}: ${cat.name}`}
                              />
                            </div>
                          )}
                        </div>

                        {hasLimit && (
                          <div className="mt-2.5 w-full h-1.5 bg-zinc-200/80 dark:bg-zinc-700/60 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${
                                isExceeded ? 'bg-rose-500' : isWarning ? 'bg-amber-500' : ''
                              }`}
                              style={{
                                backgroundColor: isExceeded || isWarning ? undefined : cat.color,
                                width: `${Math.min(100, percentage)}%`,
                              }}
                            />
                          </div>
                        )}

                        {deletingCategoryId === cat.id && (
                          <div className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-900/50 mt-3 space-y-2">
                            <h3 className="text-xs font-bold text-rose-900 dark:text-rose-100">{t('categories.deleteTitle')}</h3>
                            <p className="text-xs text-rose-800 dark:text-rose-200 leading-relaxed">{t('categories.deleteMessage')}</p>
                            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                              <button
                                type="button"
                                disabled={isDeletingCategory}
                                onClick={() => setDeletingCategoryId(null)}
                                className="min-h-11 px-3 rounded-lg text-xs font-semibold text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer"
                              >
                                {t('common.cancel')}
                              </button>
                              <button
                                type="button"
                                disabled={isDeletingCategory || isOffline}
                                title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                                onClick={() => handleDeleteCategory(cat.id)}
                                className="min-h-11 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-xs transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                {isDeletingCategory ? t('common.processing') : t('categories.deleteConfirm')}
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="mt-4 pt-4 border-t border-zinc-100 dark:border-zinc-800 space-y-2">
              <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400 tabular-nums">
                {t('categories.totalLimits')
                  .replace('{limits}', formatCurrency(totalCategoryLimits, currency))
                  .replace('{budget}', formatCurrency(walletData.wallet.monthlyBudget || 0, currency))}
              </p>
              {isLimitsOverBudget && (
                <div className="flex items-start gap-1.5 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>{t('categories.overBudgetWarning')}</span>
                </div>
              )}
            </div>
          </div>
        )}

        {section === 'data' && (
          <div className={card}>
            <CardHeader
              className="pb-4 border-b border-zinc-100 dark:border-zinc-800"
              title={t('wallet.backupCardTitle')}
              description={t('wallet.backupCardSubtitle')}
            />
            <div className="mt-4 space-y-3.5">
              <div className="p-3.5 rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-800/30">
                <p className="text-xs font-bold text-zinc-900 dark:text-white">{t('wallet.exportButton')}</p>
                <p className="text-meta text-zinc-500 mt-0.5 mb-3 leading-relaxed">{t('wallet.exportDescription')}</p>
                <button
                  type="button"
                  disabled={isExporting || isOffline}
                  title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                  data-test="export-backup"
                  onClick={handleExportWallet}
                  className={`${primaryButton} w-full disabled:opacity-50 disabled:cursor-not-allowed`}
                >
                  <Download className={`w-4 h-4 ${isExporting ? 'animate-bounce' : ''}`} />
                  <span>{isExporting ? t('common.processing') : t('wallet.exportButton')}</span>
                </button>
              </div>
              <div className="p-3.5 rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-800/30">
                <p className="text-xs font-bold text-zinc-900 dark:text-white">{t('wallet.importButton')}</p>
                <p className="text-meta text-zinc-500 mt-0.5 mb-3 leading-relaxed">{t('wallet.importDescription')}</p>
                <button
                  type="button"
                  data-test="import-backup"
                  onClick={() => setIsImportModalOpen(true)}
                  disabled={isOffline}
                  title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
                  className={`${secondaryButton} w-full disabled:opacity-50 disabled:cursor-not-allowed`}
                >
                  <Upload className="w-4 h-4" />
                  <span>{t('wallet.importButton')}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {section === 'activity' && (
          <div className={card}>
            <CardHeader
              className="pb-4 border-b border-zinc-100 dark:border-zinc-800"
              title={t('wallet.activityTitle')}
              description={t('wallet.activitySubtitle')}
            />
            <div className="mt-4 space-y-3">
              {!walletData.wallet.activityLogs || walletData.wallet.activityLogs.length === 0 ? (
                <div className="py-8 text-center">
                  <Clock className="w-6 h-6 mx-auto text-zinc-300 dark:text-zinc-600 mb-2" />
                  <p className="text-xs text-zinc-500">{t('wallet.noActivity')}</p>
                </div>
              ) : (
                walletData.wallet.activityLogs.map((log) => {
                  const dotColor =
                    log.action === 'CATEGORY_CREATED' ||
                    log.action === 'CATEGORY_UPDATED' ||
                    log.action === 'CATEGORY_DELETED'
                      ? 'bg-emerald-500'
                      : log.action === 'EXPENSE_ADDED'
                      ? 'bg-rose-500'
                      : log.action === 'BILL_PAID' || log.action === 'SUBSCRIPTION_PAID'
                      ? 'bg-teal-500'
                      : log.action === 'MEMBER_JOINED'
                      ? 'bg-blue-500'
                      : 'bg-indigo-500';
                  const actionTitle = t.activity[log.action as keyof typeof t.activity] || t.activity.generic;

                  return (
                    <div
                      key={log.id}
                      className="p-3.5 rounded-2xl bg-zinc-50/70 dark:bg-zinc-800/40 border border-zinc-200/60 dark:border-zinc-800/60 flex items-start gap-3"
                    >
                      <div className={`w-2 h-2 rounded-full ${dotColor} mt-1.5 shrink-0`} />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{actionTitle}</p>
                        <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed mt-0.5 break-words">{renderActivityDetails(log.details, t)}</p>
                        <div className="flex flex-wrap items-center gap-1.5 text-meta text-zinc-400 mt-1">
                          <Clock className="w-3 h-3" />
                          <span>{formatDate(log.timestamp, 'MMM d, yyyy · h:mm a', dateLocale)}</span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </section>

      <ImportWalletModal isOpen={isImportModalOpen} onClose={() => setIsImportModalOpen(false)} />

      <CategoryModal
        open={isCategoryModalOpen}
        category={selectedCategory}
        onClose={() => {
          setIsCategoryModalOpen(false);
          setSelectedCategory(null);
        }}
        onSaved={() => {
          setIsCategoryModalOpen(false);
          setSelectedCategory(null);
        }}
      />
    </div>
  );
}
