'use client';

import { DISABLED_MUTED } from '@/lib/disabled-styles';
import React, { useState, useMemo, useEffect } from 'react';
import { CreditCard, Plus, Search, Tag, ArrowUpDown, Users, RotateCcw, Layers, SlidersHorizontal, X, PiggyBank, UserX } from 'lucide-react';
import { clsx } from 'clsx';
import { useApp, ExpenseItem } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { formatCurrency } from '@/lib/formatters';
import { formatCalendarDate } from '@/lib/calendar-date';
import { displayMemberName } from '@/lib/account-deletion';
import { ItemRow } from '@/components/ui/item-row';
import { Dialog } from '@/components/ui/dialog';
import { ExpenseDetailSheet } from '@/components/expenses/expense-detail-sheet';
import { PendingPaymentsBanner } from '@/components/inbox/pending-payments-banner';
import { apiFetch } from '@/lib/api-client';
import { isNetworkError } from '@/lib/offline-snapshot';

type SortKey = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';
const SORT_KEYS: SortKey[] = ['date-desc', 'date-asc', 'amount-desc', 'amount-asc'];
const SORT_LABEL: Record<SortKey, string> = {
  'date-desc': 'expenses.sortBy.newest',
  'date-asc': 'expenses.sortBy.oldest',
  'amount-desc': 'expenses.sortBy.highest',
  'amount-asc': 'expenses.sortBy.lowest',
};

const selectClass =
  'min-w-0 max-w-full text-xs py-2 px-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/50 text-zinc-800 dark:text-zinc-200 font-semibold';

/* A toggle chip: a thumb-sized pill inside the phone filter sheet. */
function FilterChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={clsx(
        'min-h-11 px-3.5 rounded-full border text-sm font-semibold inline-flex items-center cursor-pointer transition-colors',
        active
          ? 'bg-indigo-600 border-indigo-600 text-white'
          : 'bg-zinc-50 dark:bg-zinc-950/50 border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800'
      )}
    >
      {children}
    </button>
  );
}

export default function ExpensesPage() {
  const { walletData, activeWalletId, isLoading, openAddForm, setIsNewWalletOpen, selectedMonth, isOffline } = useApp();
  const { t, dateLocale } = useTranslation();

  const [expensesList, setExpensesList] = useState<ExpenseItem[]>([]);
  const [fetchedKey, setFetchedKey] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedUser, setSelectedUser] = useState('ALL');
  const [sortBy, setSortBy] = useState<SortKey>('date-desc');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [openedId, setOpenedId] = useState<string | null>(null);

  const currentFetchKey = activeWalletId ? `${activeWalletId}:${selectedMonth}` : null;
  const isFetched = Boolean(currentFetchKey && fetchedKey === currentFetchKey);

  useEffect(() => {
    // Offline: the cached walletData.monthExpenses is the whole list; never clear or refetch it.
    if (!activeWalletId || isOffline) return;
    let isMounted = true;
    const fetchKey = `${activeWalletId}:${selectedMonth}`;
    const fetchExpenses = async () => {
      try {
        const res = await apiFetch(`/api/expenses?walletId=${activeWalletId}&month=${selectedMonth}`);
        if (res.ok) {
          const data = await res.json();
          if (isMounted) {
            setExpensesList(data.expenses || []);
            setFetchedKey(fetchKey);
          }
        }
      } catch (err) {
        // A network failure keeps the snapshot list already on screen.
        if (!isNetworkError(err)) console.error('Failed to fetch full expenses:', err);
      }
    };
    void fetchExpenses();
    return () => {
      isMounted = false;
    };
  }, [activeWalletId, selectedMonth, walletData, isOffline]);

  const currency = walletData?.wallet.currency || 'EUR';
  const effectiveExpenses = useMemo(() => {
    if (!activeWalletId) return [];
    if (isFetched) return expensesList;
    return walletData?.monthExpenses || [];
  }, [activeWalletId, isFetched, expensesList, walletData?.monthExpenses]);

  const filteredExpenses = useMemo(() => {
    let list = [...effectiveExpenses];
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        (e) =>
          e.title.toLowerCase().includes(q) ||
          (e.notes && e.notes.toLowerCase().includes(q)) ||
          e.user?.name?.toLowerCase().includes(q)
      );
    }
    if (selectedCategory !== 'ALL') list = list.filter((e) => e.categoryId === selectedCategory);
    if (selectedUser !== 'ALL') list = list.filter((e) => e.userId === selectedUser);
    list.sort((a, b) => {
      if (sortBy === 'date-desc') return new Date(b.date).getTime() - new Date(a.date).getTime();
      if (sortBy === 'date-asc') return new Date(a.date).getTime() - new Date(b.date).getTime();
      if (sortBy === 'amount-desc') return b.amount - a.amount;
      return a.amount - b.amount;
    });
    return list;
  }, [effectiveExpenses, search, selectedCategory, selectedUser, sortBy]);

  // Budget view: the part paid from a goal was already budgeted through the monthly deposits.
  const totalFilteredSpent = filteredExpenses.reduce(
    (sum, e) => sum + Math.max(0, e.amount - (e.savingsFundedAmount ?? 0)),
    0
  );

  const categoryName = walletData?.categories.find((c) => c.id === selectedCategory)?.name;
  const payerName = walletData?.wallet.members?.find((m) => m.user.id === selectedUser)?.user.name;
  const isFiltering = search.trim() !== '' || selectedCategory !== 'ALL' || selectedUser !== 'ALL';
  const sheetFilterCount = (selectedCategory !== 'ALL' ? 1 : 0) + (selectedUser !== 'ALL' ? 1 : 0) + (sortBy !== 'date-desc' ? 1 : 0);

  const resetFilters = () => {
    setSearch('');
    setSelectedCategory('ALL');
    setSelectedUser('ALL');
    setSortBy('date-desc');
  };

  /* The opened expense is read from the live list so an edit never leaves the sheet stale. */
  const opened = openedId ? effectiveExpenses.find((e) => e.id === openedId) ?? null : null;

  if (isLoading && !walletData) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4">
        <div className="w-10 h-10 border-4 border-emerald-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-sm font-semibold text-zinc-500">{t('expenses.loadingExpenses')}</p>
      </div>
    );
  }

  if (!walletData) {
    return (
      <div className="max-w-xl mx-auto text-center py-20 px-4">
        <div className="w-16 h-16 rounded-3xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center mx-auto mb-4 border border-indigo-200/80 dark:border-indigo-800 shadow-md">
          <Layers className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-black text-zinc-900 dark:text-white">{t('expenses.noWalletSelected')}</h1>
        <p className="text-sm text-zinc-500 mt-2 mb-6">{t('expenses.noWalletDesc')}</p>
        <button
          type="button"
          onClick={() => setIsNewWalletOpen(true)}
          className="px-6 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-md transition-all cursor-pointer"
        >
          {t('nav.createNewWallet')}
        </button>
      </div>
    );
  }

  const members = walletData.wallet.members ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h1 className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-white tracking-tight">
          {t('expenses.title')}
        </h1>
        <button
          type="button"
          onClick={() => openAddForm()}
          aria-disabled={isOffline || undefined}
          title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
          className={`min-w-0 max-w-full min-h-11 sm:min-h-0 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold text-center break-words shadow-md shadow-emerald-600/20 flex items-center gap-1.5 transition-all hover:scale-[1.02] active:scale-[0.98] cursor-pointer ${DISABLED_MUTED} disabled:hover:scale-100`}
        >
          <Plus className="w-4 h-4" />
          <span>{t('expenses.addNew')}</span>
        </button>
      </div>

      <PendingPaymentsBanner />

      {/* Search; below sm the other filters live in a sheet, from sm they are a dropdown row. */}
      <div className="flex flex-col md:flex-row md:items-center gap-2 p-2.5 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-sm">
        <div className="flex items-center gap-2 flex-1 min-w-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" aria-hidden="true" />
            <input
              type="text"
              data-test="expenses-search"
              aria-label={t('expenses.searchLabel')}
              placeholder={t('expenses.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full min-h-11 sm:min-h-10 pl-9 pr-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-950/50 text-xs text-zinc-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
            />
          </div>
          <button
            type="button"
            data-test="expenses-filters-open"
            onClick={() => setFiltersOpen(true)}
            className="sm:hidden min-w-0 min-h-11 px-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/50 text-sm font-semibold text-zinc-800 dark:text-zinc-200 inline-flex items-center gap-1.5 break-words cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
            {t('expenses.filters.button')}
            {sheetFilterCount > 0 && (
              <span className="min-w-5 h-5 px-1 rounded-full bg-indigo-600 text-white text-chip font-bold inline-flex items-center justify-center tabular-nums">
                {sheetFilterCount}
              </span>
            )}
          </button>
        </div>

        <div className="hidden sm:flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <Tag className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
            <select
              aria-label={t('expenses.filters.category')}
              data-test="expenses-filter-category"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className={selectClass}
            >
              <option value="ALL">{t('expenses.allCategories')}</option>
              {walletData.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
            <select
              aria-label={t('expenses.filters.payer')}
              data-test="expenses-filter-payer"
              value={selectedUser}
              onChange={(e) => setSelectedUser(e.target.value)}
              className={selectClass}
            >
              <option value="ALL">{t('expenses.allPayers')}</option>
              {members.map((m) => (
                <option key={m.user.id} value={m.user.id}>
                  {m.user.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-1.5">
            <ArrowUpDown className="w-3.5 h-3.5 text-zinc-400" aria-hidden="true" />
            <select
              aria-label={t('expenses.sortBy.label')}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortKey)}
              className={selectClass}
            >
              {SORT_KEYS.map((k) => (
                <option key={k} value={k}>
                  {t(SORT_LABEL[k])}
                </option>
              ))}
            </select>
          </div>
          {isFiltering && (
            <button
              type="button"
              onClick={resetFilters}
              aria-label={t('expenses.resetFilters')}
              title={t('expenses.resetFilters')}
              className="size-9 rounded-xl inline-flex items-center justify-center text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Active sheet filters stay visible (and removable) on phones. */}
        {(categoryName || payerName) && (
          <div className="sm:hidden flex flex-wrap gap-2">
            {categoryName && (
              <button
                type="button"
                onClick={() => setSelectedCategory('ALL')}
                aria-label={interpolate(t('expenses.filters.remove'), { name: categoryName })}
                className="min-h-11 pl-3.5 pr-2.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/60 text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {categoryName}
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
            {payerName && (
              <button
                type="button"
                onClick={() => setSelectedUser('ALL')}
                aria-label={interpolate(t('expenses.filters.remove'), { name: payerName })}
                className="min-h-11 pl-3.5 pr-2.5 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-800/60 text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {payerName}
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </div>

      <div className="rounded-3xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-sm overflow-hidden">
        <div className="px-4 sm:px-6 py-3 border-b border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs font-semibold text-zinc-500">
          <span data-test="expenses-count">
            {interpolate(
              t(filteredExpenses.length === 1 ? 'expenses.transactionsMatchCountOne' : 'expenses.transactionsMatchCountMany'),
              { count: filteredExpenses.length }
            )}
          </span>
          <span>
            {t('expenses.totalFiltered')}:{' '}
            <strong className="text-zinc-900 dark:text-white tabular-nums" data-test="expenses-total">
              {formatCurrency(totalFilteredSpent, currency)}
            </strong>
          </span>
        </div>

        {filteredExpenses.length === 0 ? (
          <div className="text-center py-16 px-4">
            <CreditCard className="w-12 h-12 text-zinc-300 dark:text-zinc-700 mx-auto mb-3" />
            <p className="text-base font-bold text-zinc-800 dark:text-zinc-200">{t('expenses.noMatching')}</p>
            <p className="text-xs text-zinc-500 mt-1 max-w-sm mx-auto">{t('expenses.noMatchingSub')}</p>
            {isFiltering && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-4 min-h-11 px-4 rounded-xl text-xs font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer"
              >
                {t('expenses.clearAllFilters')}
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
            {filteredExpenses.map((exp) => (
              <ItemRow
                key={exp.id}
                testId="expense-row"
                className="px-4 sm:px-6 py-2.5 hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40 transition-colors"
                onSelect={() => setOpenedId(exp.id)}
                leading={
                  !exp.user ? (
                    <div className="size-8 rounded-full bg-zinc-100 dark:bg-zinc-800 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center text-zinc-400 dark:text-zinc-500">
                      <UserX className="w-4 h-4" aria-hidden="true" />
                    </div>
                  ) : exp.user.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={exp.user.avatarUrl}
                      alt=""
                      className="size-8 rounded-full object-cover ring-1 ring-zinc-300 dark:ring-zinc-700"
                    />
                  ) : (
                    <div className="size-8 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-xs font-bold text-white">
                      {/* i18n-ignore: fallback avatar initial */}
                      {exp.user.name?.slice(0, 1) || 'U'}
                    </div>
                  )
                }
                title={exp.title}
                titleText={exp.title}
                badges={
                  exp.category ? (
                    <span
                      className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded-md text-chip font-bold"
                      style={{ backgroundColor: `${exp.category.color}15`, color: exp.category.color }}
                    >
                      <span className="size-1.5 rounded-full" style={{ backgroundColor: exp.category.color }} aria-hidden="true" />
                      {exp.category.name}
                    </span>
                  ) : undefined
                }
                meta={
                  <span>
                    {formatCalendarDate(exp.date, 'd MMM', dateLocale)}
                    {` · ${displayMemberName(exp.user, t('common.formerMember'))}`}
                  </span>
                }
                amount={
                  <span className="inline-flex items-center gap-1">
                    {(exp.savingsFundedAmount ?? 0) > 0 && (
                      <PiggyBank className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-label={t('expenses.detail.fromGoal')} />
                    )}
                    <span>−{formatCurrency(exp.amount, currency)}</span>
                  </span>
                }
              />
            ))}
          </div>
        )}
      </div>

      {opened && <ExpenseDetailSheet expense={opened} onClose={() => setOpenedId(null)} />}

      {filtersOpen && (
        <Dialog
          onClose={() => setFiltersOpen(false)}
          size="sm"
          title={t('expenses.filters.title')}
          footer={
            <>
              <button
                type="button"
                onClick={resetFilters}
                disabled={!isFiltering && sortBy === 'date-desc'}
                className="min-h-12 px-4 rounded-2xl text-sm font-semibold text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 cursor-pointer disabled:opacity-50"
              >
                {t('expenses.clearAllFilters')}
              </button>
              <button
                type="button"
                onClick={() => setFiltersOpen(false)}
                data-test="expenses-filters-apply"
                className="min-h-12 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold cursor-pointer"
              >
                {interpolate(
                  t(filteredExpenses.length === 1 ? 'expenses.filters.showOne' : 'expenses.filters.showMany'),
                  { count: filteredExpenses.length }
                )}
              </button>
            </>
          }
        >
          <div className="space-y-5">
            <fieldset>
              <legend className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-2">{t('expenses.filters.category')}</legend>
              <div className="flex flex-wrap gap-2">
                <FilterChip active={selectedCategory === 'ALL'} onClick={() => setSelectedCategory('ALL')}>
                  {t('expenses.allCategories')}
                </FilterChip>
                {walletData.categories.map((c) => (
                  <FilterChip key={c.id} active={selectedCategory === c.id} onClick={() => setSelectedCategory(c.id)}>
                    {c.name}
                  </FilterChip>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-2">{t('expenses.filters.payer')}</legend>
              <div className="flex flex-wrap gap-2">
                <FilterChip active={selectedUser === 'ALL'} onClick={() => setSelectedUser('ALL')}>
                  {t('expenses.allPayers')}
                </FilterChip>
                {members.map((m) => (
                  <FilterChip key={m.user.id} active={selectedUser === m.user.id} onClick={() => setSelectedUser(m.user.id)}>
                    {m.user.name}
                  </FilterChip>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="text-xs font-bold uppercase tracking-wider text-zinc-400 mb-2">{t('expenses.sortBy.label')}</legend>
              <div className="flex flex-wrap gap-2">
                {SORT_KEYS.map((k) => (
                  <FilterChip key={k} active={sortBy === k} onClick={() => setSortBy(k)}>
                    {t(SORT_LABEL[k])}
                  </FilterChip>
                ))}
              </div>
            </fieldset>
          </div>
        </Dialog>
      )}
    </div>
  );
}
