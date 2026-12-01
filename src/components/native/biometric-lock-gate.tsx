'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Fingerprint, KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import {
  authenticateWithBiometrics,
  checkBiometricAvailability,
  registerAppStateChangeHandler,
  useIsNativeShell,
  type BiometricAvailability,
  type BiometricPromptOutcome,
} from '@/lib/native-bridge';
import {
  DEFAULT_BIOMETRIC_GRACE_MS,
  clearBiometricPreferences,
  isBiometricEnabledForUser,
  shouldLockOnColdStart,
  shouldLockOnResume,
  shouldPromptPasswordOnLostEnrollment,
} from '@/lib/biometric';
import { normalizePathname } from '@/lib/navigation';

type GatePhase = 'checking' | 'locked' | 'unlocked';
type LockError = 'cancelled' | 'failed' | 'lockout' | 'enrollmentRemoved';

/**
 * Optional biometric entry lock for the native app.
 *
 * The gate decides synchronously from the stored per-user preference, so the budget screens are
 * never mounted while a lock is due — not even for one paint while `isAvailable()` resolves.
 * Browsers, mock mode, signed-out visitors and users without the preference pass straight through.
 */
export function BiometricLockGate({ children }: { children: React.ReactNode }) {
  const { currentUser, authMode, isAuthLoading, logout } = useApp();
  const { t } = useTranslation();
  const isNative = useIsNativeShell();
  const pathname = usePathname();

  const [phase, setPhase] = useState<GatePhase>('checking');
  const [checkedUserId, setCheckedUserId] = useState<string | null>(null);
  const [availability, setAvailability] = useState<BiometricAvailability | null>(null);
  const [isPrompting, setIsPrompting] = useState(false);
  const [error, setLockError] = useState<LockError | null>(null);

  const initializedRef = useRef<string | null>(null);
  const promptingRef = useRef(false);
  const backgroundedAtRef = useRef<number | null>(null);

  const userId = currentUser?.id ?? null;
  const enabled = userId ? isBiometricEnabledForUser(userId) : false;
  const sessionUnlocked = Boolean(userId) && checkedUserId === userId && phase === 'unlocked';
  const requiresLock = isNative && authMode === 'normal' && !isAuthLoading && Boolean(userId) && enabled;
  const showLock = requiresLock && !sessionUnlocked;

  const lockErrorForOutcome = useCallback(
    (reason: Exclude<BiometricPromptOutcome, 'authenticated'> | undefined): LockError => {
      switch (reason) {
        case 'cancelled':
          return 'cancelled';
        case 'lockout':
          return 'lockout';
        case 'not_enrolled':
          return 'enrollmentRemoved';
        default:
          return 'failed';
      }
    },
    []
  );

  const promptBiometrics = useCallback(async () => {
    if (!userId || promptingRef.current) return;
    promptingRef.current = true;
    setIsPrompting(true);
    setLockError(null);
    try {
      const result = await authenticateWithBiometrics({
        title: t('biometric.promptTitle'),
        subtitle: t('biometric.promptSubtitle'),
        negativeButtonText: t('biometric.cancelButton'),
      });
      if (result.authenticated) {
        setLockError(null);
        setCheckedUserId(userId);
        setPhase('unlocked');
        return;
      }
      if (result.reason === 'not_enrolled') {
        // The OS lost the enrollment between the availability check and the prompt: hide the
        // now-doomed unlock button and keep the password fallback.
        setAvailability({ available: false, biometryType: 'none', reason: 'none_enrolled' });
      }
      setLockError(lockErrorForOutcome(result.reason));
    } catch {
      setLockError('failed');
    } finally {
      promptingRef.current = false;
      setIsPrompting(false);
    }
  }, [lockErrorForOutcome, t, userId]);

  // Cold start: decide whether this session must begin locked, before the app chrome mounts.
  useEffect(() => {
    if (!isNative || authMode !== 'normal' || isAuthLoading) return;

    if (!userId) {
      // Signed out: the next account is evaluated from scratch. The lock state itself is moot
      // because `showLock` requires a current user.
      initializedRef.current = null;
      return;
    }

    if (initializedRef.current === userId) return;
    initializedRef.current = userId;

    if (!isBiometricEnabledForUser(userId)) {
      // Mark the session unlocked after the effect turn, so turning the switch on in Profile
      // does not immediately lock the screen the user is standing on. The microtask also keeps
      // this effect free of synchronous cascading renders.
      void Promise.resolve().then(() => {
        setCheckedUserId(userId);
        setPhase('unlocked');
        setAvailability(null);
        setLockError(null);
      });
      return;
    }

    void (async () => {
      const availabilityResult = await checkBiometricAvailability();
      setAvailability(availabilityResult);
      setCheckedUserId(userId);

      if (
        shouldPromptPasswordOnLostEnrollment({
          isNative,
          hasUser: true,
          enabled: true,
          available: availabilityResult.available,
          reason: availabilityResult.reason,
        })
      ) {
        setLockError('enrollmentRemoved');
        setPhase('locked');
        return;
      }

      if (
        shouldLockOnColdStart({
          isNative,
          hasUser: true,
          enabled: true,
          available: availabilityResult.available,
        })
      ) {
        setPhase('locked');
        void promptBiometrics();
      } else {
        setPhase('unlocked');
      }
    })();
  }, [authMode, isAuthLoading, isNative, promptBiometrics, userId]);

  // Background -> resume: re-lock after the grace period. The system prompt itself steals focus,
  // so backgrounding while a prompt is in flight is ignored and cannot cause a re-lock loop.
  useEffect(() => {
    if (!isNative || authMode !== 'normal') return;

    const unsubscribe = registerAppStateChangeHandler((isActive) => {
      if (!isActive) {
        if (promptingRef.current) return;
        backgroundedAtRef.current = Date.now();
        return;
      }

      if (promptingRef.current) return;
      const backgroundedAt = backgroundedAtRef.current;
      backgroundedAtRef.current = null;
      if (backgroundedAt === null || !userId) return;
      if (!isBiometricEnabledForUser(userId)) return;

      const nowMs = Date.now();
      const graceMs =
        typeof window !== 'undefined'
          ? window.__AURA_NATIVE_MOCK__?.biometric?.backgroundGraceMs ??
            DEFAULT_BIOMETRIC_GRACE_MS
          : DEFAULT_BIOMETRIC_GRACE_MS;

      const shouldLock = shouldLockOnResume({
        isNative,
        hasUser: true,
        enabled: true,
        // The lock preference is what matters here; a device that lost its enrollment
        // still locks and then offers the password fallback.
        available: true,
        backgroundedAtMs: backgroundedAt,
        nowMs,
        graceMs,
      });
      if (!shouldLock) return;

      void (async () => {
        const availabilityResult = await checkBiometricAvailability();
        setAvailability(availabilityResult);
        setCheckedUserId(userId);
        setLockError(null);
        setPhase('locked');

        if (
          shouldPromptPasswordOnLostEnrollment({
            isNative,
            hasUser: true,
            enabled: true,
            available: availabilityResult.available,
            reason: availabilityResult.reason,
          })
        ) {
          setLockError('enrollmentRemoved');
          return;
        }

        void promptBiometrics();
      })();
    });

    return unsubscribe;
  }, [authMode, isNative, promptBiometrics, userId]);

  const handlePasswordFallback = async () => {
    if (userId) clearBiometricPreferences(userId);
    await logout({ next: normalizePathname(pathname) ?? '/' });
  };

  if (!showLock) return <>{children}</>;

  const isChecking = phase === 'checking' && availability === null;
  const enrollmentLost =
    availability !== null &&
    shouldPromptPasswordOnLostEnrollment({
      isNative,
      hasUser: Boolean(userId),
      enabled,
      available: availability.available,
      reason: availability.reason,
    });

  const errorMessage =
    error === 'cancelled'
      ? t('biometric.cancelledError')
      : error === 'lockout'
        ? t('biometric.lockoutError')
        : error === 'enrollmentRemoved'
          ? t('biometric.enrollmentRemovedError')
          : error === 'failed'
            ? t('biometric.failedError')
            : null;

  return (
    <div
      data-test="biometric-lock-screen"
      className="min-h-screen flex items-center justify-center bg-zinc-50 dark:bg-zinc-950 px-4 pt-[max(2rem,env(safe-area-inset-top,0px))] pb-[max(2rem,env(safe-area-inset-bottom,0px))]"
    >
      <div className="w-full max-w-sm bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800/80 rounded-3xl p-6 sm:p-8 shadow-xl shadow-zinc-900/5 dark:shadow-black/20 text-center space-y-5">
        <div className="mx-auto w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-600 to-sky-500 text-white flex items-center justify-center shadow-lg shadow-indigo-600/25">
          <ShieldCheck className="w-7 h-7" aria-hidden="true" />
        </div>

        <div className="space-y-1.5">
          <h1 className="text-lg font-black tracking-tight text-zinc-900 dark:text-white">
            {t('biometric.lockTitle')}
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            {t('biometric.lockSubtitle')}
          </p>
          {currentUser?.email && (
            <p className="text-xs text-zinc-500 dark:text-zinc-400 [overflow-wrap:anywhere] max-w-full">
              {currentUser.email}
            </p>
          )}
        </div>

        {errorMessage && (
          <p
            role="alert"
            data-test="biometric-lock-error"
            className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200/80 dark:border-rose-900/50 text-xs font-medium text-rose-700 dark:text-rose-300 text-left [overflow-wrap:anywhere]"
          >
            {errorMessage}
          </p>
        )}

        {isChecking ? (
          <div className="flex items-center justify-center gap-2 py-2 text-xs text-zinc-500 dark:text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            <span>{t('biometric.checkingAvailability')}</span>
          </div>
        ) : (
          <div className="space-y-2.5">
            {!enrollmentLost && (
              <button
                type="button"
                data-test="biometric-unlock-btn"
                onClick={() => void promptBiometrics()}
                disabled={isPrompting}
                className="w-full inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm shadow-sm transition-all hover:scale-[1.01] active:scale-[0.99] cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isPrompting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>{t('biometric.unlockingButton')}</span>
                  </>
                ) : (
                  <>
                    <Fingerprint className="w-4 h-4" aria-hidden="true" />
                    <span>{t('biometric.unlockButton')}</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              data-test="biometric-password-fallback"
              onClick={() => void handlePasswordFallback()}
              className="w-full inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-950/40 hover:bg-zinc-100 dark:hover:bg-zinc-800/60 text-zinc-700 dark:text-zinc-300 font-semibold text-sm transition-colors cursor-pointer"
            >
              <KeyRound className="w-4 h-4" aria-hidden="true" />
              <span>{t('biometric.usePasswordButton')}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
