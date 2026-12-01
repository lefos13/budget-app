'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Loader2, Lock, ShieldAlert, Trash2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { translateApiError } from '@/lib/i18n/api-errors';
import { apiFetch } from '@/lib/api-client';

interface BlockedBudget {
  id: string;
  name: string;
}

/**
 * The one confirmed, password-verified account deletion form (ADR-0003). It is rendered by the
 * Profile page and by the public `/delete-account` page, so both flows behave identically.
 *
 * Deleting is irreversible: the button stays disabled until the password is typed and the
 * acknowledgement is ticked. A `409` names the shared budgets that still need a new owner.
 */
export function AccountDeletionCard({ id = 'account-deletion' }: { id?: string }) {
  const { currentUser, authMode, logout, showToast, isOffline } = useApp();
  const { t } = useTranslation();

  const [password, setPassword] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockedBudgets, setBlockedBudgets] = useState<BlockedBudget[]>([]);
  const [isDeleting, setIsDeleting] = useState(false);

  if (!currentUser) return null;

  const isMockMode = authMode !== 'normal';
  const canSubmit = !isMockMode && confirmed && password.length > 0 && !isDeleting && !isOffline;

  const handleDelete = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setBlockedBudgets([]);

    if (!password) {
      setError(t('deleteAccount.passwordRequired'));
      return;
    }
    if (!confirmed) return;

    setIsDeleting(true);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentUser.id) headers['x-user-id'] = currentUser.id;

      const res = await apiFetch('/api/auth/me', {
        method: 'DELETE',
        headers,
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.status === 409 && Array.isArray(data.blockedBudgets)) {
        const blocked = data.blockedBudgets as BlockedBudget[];
        setBlockedBudgets(blocked);
        setError(blocked.length === 1 ? t('deleteAccount.blockedTitle') : t('deleteAccount.blockedTitlePlural'));
        return;
      }
      if (!res.ok) {
        setError(
          res.status === 400 && data.error === 'Current password is incorrect'
            ? t('deleteAccount.wrongPassword')
            : res.status === 400 && data.error === 'Password confirmation required'
            ? t('deleteAccount.passwordRequired')
            : translateApiError(data.error, res.status, t)
        );
        return;
      }

      setPassword('');
      setConfirmed(false);
      await logout();
      showToast(t('deleteAccount.successToast'));
    } catch (err) {
      console.error('Failed to delete account:', err);
      setError(t('deleteAccount.failed'));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="bg-white dark:bg-zinc-900 border border-rose-200/80 dark:border-rose-900/50 rounded-3xl p-5 sm:p-8 shadow-sm space-y-5"
    >
      <div className="flex items-start gap-3">
        <div className="size-10 shrink-0 rounded-2xl bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 flex items-center justify-center border border-rose-200/80 dark:border-rose-900/60">
          <ShieldAlert className="w-5 h-5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h2
            id={`${id}-title`}
            data-test="account-deletion-title"
            className="text-base font-bold text-zinc-900 dark:text-white break-words"
          >
            {t('deleteAccount.sectionTitle')}
          </h2>
          <p className="text-xs sm:text-sm text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
            {t('deleteAccount.sectionBody')}
          </p>
        </div>
      </div>

      <ul className="space-y-2 text-xs sm:text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
        <li className="flex items-start gap-2">
          <span className="size-1.5 rounded-full bg-rose-500 mt-2 shrink-0" aria-hidden="true" />
          <span className="min-w-0">{t('deleteAccount.soloNotice')}</span>
        </li>
        <li className="flex items-start gap-2">
          <span className="size-1.5 rounded-full bg-emerald-500 mt-2 shrink-0" aria-hidden="true" />
          <span className="min-w-0">{t('deleteAccount.sharedNotice')}</span>
        </li>
      </ul>

      {isMockMode ? (
        <p
          data-test="account-deletion-mock-note"
          className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200/80 dark:border-amber-900/40 text-xs sm:text-sm text-amber-800 dark:text-amber-300 leading-relaxed"
        >
          {t('deleteAccount.mockModeNote')}
        </p>
      ) : (
        <form onSubmit={handleDelete} className="space-y-4">
          {error && (
            <div
              role="alert"
              data-test="account-deletion-error"
              className="p-4 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200/80 dark:border-rose-900/50 text-rose-700 dark:text-rose-400 text-xs sm:text-sm font-medium space-y-2"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span className="min-w-0">{error}</span>
              </div>
              {blockedBudgets.length > 0 && (
                <div className="pl-6 space-y-1.5">
                  <p className="font-normal text-rose-700/90 dark:text-rose-300/90">
                    {blockedBudgets.length === 1 ? t('deleteAccount.blockedBodySingle') : t('deleteAccount.blockedBody')}
                  </p>
                  <ul data-test="account-deletion-blocked-budgets" className="list-disc list-inside space-y-0.5">
                    {blockedBudgets.map((budget) => (
                      <li key={budget.id} className="break-words font-semibold">
                        {budget.name}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div>
            <label
              htmlFor={`${id}-password`}
              className="block text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-400 mb-1.5"
            >
              {t('deleteAccount.passwordLabel')}
            </label>
            <div className="relative">
              <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-zinc-400">
                <Lock className="w-4 h-4" aria-hidden="true" />
              </div>
              <input
                id={`${id}-password`}
                data-test="account-deletion-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={t('deleteAccount.passwordPlaceholder')}
                className="w-full min-h-11 pl-10 pr-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-950/50 text-zinc-900 dark:text-white text-sm focus:outline-hidden focus:ring-2 focus:ring-rose-500 transition-all placeholder:text-zinc-400"
              />
            </div>
          </div>

          <label
            htmlFor={`${id}-confirm`}
            className="flex items-start gap-3 min-h-11 py-2 cursor-pointer select-none"
          >
            <input
              id={`${id}-confirm`}
              data-test="account-deletion-confirm"
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              className="mt-0.5 size-5 shrink-0 rounded-md accent-rose-600 dark:[color-scheme:dark] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-500 cursor-pointer"
            />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                {t('deleteAccount.confirmLabel')}
              </span>
              <span className="block text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                {t('deleteAccount.confirmHint')}
              </span>
            </span>
          </label>

          <button
            type="submit"
            data-test="account-deletion-submit"
            disabled={!canSubmit}
            title={isOffline ? t('offline.readOnlyActionNotice') : undefined}
            className="w-full min-h-11 px-5 py-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm shadow-md shadow-rose-600/20 transition-all active:scale-[0.99] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-rose-600 flex items-center justify-center gap-2"
          >
            {isDeleting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>{t('deleteAccount.deleting')}</span>
              </>
            ) : (
              <>
                <Trash2 className="w-4 h-4" aria-hidden="true" />
                <span>{t('deleteAccount.deleteButton')}</span>
              </>
            )}
          </button>
        </form>
      )}

      <Link
        href="/privacy"
        className="inline-flex items-center min-h-11 text-xs sm:text-sm font-semibold text-indigo-600 dark:text-indigo-400 hover:underline break-words"
      >
        {t('deleteAccount.privacyLink')}
      </Link>
    </section>
  );
}
