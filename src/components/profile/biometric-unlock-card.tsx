'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Fingerprint, Loader2, ShieldCheck } from 'lucide-react';
import { clsx } from 'clsx';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import {
  authenticateWithBiometrics,
  checkBiometricAvailability,
  useIsNativeShell,
  type BiometricPromptOutcome,
} from '@/lib/native-bridge';
import {
  isBiometricEnabledForUser,
  setBiometricEnabledForUser,
  shouldShowBiometricSetting,
} from '@/lib/biometric';

/**
 * Profile switch for the optional entry lock. Hidden on the web and on native devices without
 * an enrolled biometric credential, so a missing sensor never becomes a dead control.
 */
export function BiometricUnlockCard() {
  const { currentUser, authMode, showToast } = useApp();
  const { t } = useTranslation();
  const isNative = useIsNativeShell();

  const [available, setAvailable] = useState<boolean | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const userId = currentUser?.id ?? null;

  useEffect(() => {
    if (!isNative || authMode !== 'normal' || !userId) return;
    let cancelled = false;
    void (async () => {
      const availability = await checkBiometricAvailability();
      if (cancelled) return;
      setAvailable(availability.available);
      setEnabled(isBiometricEnabledForUser(userId));
    })();
    return () => {
      cancelled = true;
    };
  }, [isNative, authMode, userId]);

  const errorForOutcome = useCallback(
    (reason: Exclude<BiometricPromptOutcome, 'authenticated'> | undefined): string => {
      switch (reason) {
        case 'cancelled':
          return t('biometric.cancelledError');
        case 'lockout':
          return t('biometric.lockoutError');
        case 'not_enrolled':
          return t('biometric.enrollmentRemovedError');
        default:
          return t('biometric.failedError');
      }
    },
    [t]
  );

  const handleToggle = async () => {
    if (!userId || available === null || isBusy) return;

    if (enabled) {
      setBiometricEnabledForUser(userId, false);
      setEnabled(false);
      setError(null);
      showToast(t('biometric.disableSuccess'));
      return;
    }

    setIsBusy(true);
    setError(null);
    try {
      const result = await authenticateWithBiometrics({
        title: t('biometric.promptTitle'),
        subtitle: t('biometric.promptSubtitle'),
        negativeButtonText: t('biometric.cancelButton'),
      });
      if (!result.authenticated) {
        setError(errorForOutcome(result.reason));
        return;
      }
      setBiometricEnabledForUser(userId, true);
      setEnabled(true);
      showToast(t('biometric.enableSuccess'));
    } catch {
      setError(t('biometric.enableFailed'));
    } finally {
      setIsBusy(false);
    }
  };

  if (!userId) return null;
  if (available === null) return null;
  if (!shouldShowBiometricSetting({ isNative, authMode, available })) return null;

  return (
    <section
      id="biometric"
      aria-labelledby="profile-biometric-title"
      className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800/80 rounded-3xl p-6 sm:p-8 shadow-sm space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0 flex-1 basis-64">
          <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-100 dark:border-indigo-900/50 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
            <Fingerprint className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2
              id="profile-biometric-title"
              className="text-base font-bold text-zinc-900 dark:text-white flex flex-wrap items-center gap-2"
            >
              <span>{t('biometric.title')}</span>
              <span
                className={clsx(
                  'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-chip font-semibold border',
                  enabled
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/60'
                    : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300 border-zinc-200/80 dark:border-zinc-700/80'
                )}
              >
                {enabled ? (
                  <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                ) : null}
                <span>{enabled ? t('biometric.enabledBadge') : t('biometric.disabledBadge')}</span>
              </span>
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 max-w-md">
              {t('biometric.subtitle')}
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={t('biometric.toggleLabel')}
          data-test="biometric-toggle"
          onClick={() => void handleToggle()}
          disabled={isBusy}
          className="relative inline-flex min-h-11 min-w-12 items-center justify-center shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
        >
          <span
            className={clsx(
              'relative flex h-7 w-12 items-center rounded-full transition-colors duration-200',
              enabled ? 'bg-indigo-600' : 'bg-zinc-300 dark:bg-zinc-700'
            )}
          >
            <span
              className={clsx(
                'inline-flex h-5 w-5 items-center justify-center rounded-full bg-white shadow-sm transition-transform duration-200',
                enabled ? 'translate-x-6' : 'translate-x-1'
              )}
            >
              {isBusy ? (
                <Loader2 className="w-3 h-3 text-indigo-600 animate-spin" aria-hidden="true" />
              ) : null}
            </span>
          </span>
        </button>
      </div>

      {error && (
        <p
          role="alert"
          data-test="biometric-setting-error"
          className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200/80 dark:border-rose-900/50 text-xs font-medium text-rose-700 dark:text-rose-300"
        >
          {error}
        </p>
      )}
    </section>
  );
}
