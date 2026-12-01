'use client';

import React, { useState, useEffect, useRef, useSyncExternalStore, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Wallet, Lock, Mail, ArrowRight, Sparkles, AlertCircle, Loader2, KeyRound } from 'lucide-react';
import {
  browserSupportsWebAuthn,
  browserSupportsWebAuthnAutofill,
  startAuthentication,
  WebAuthnAbortService,
} from '@simplewebauthn/browser';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { translateApiError } from '@/lib/i18n/api-errors';
import { interpolate } from '@/lib/i18n/translator';
import { safeNextPath, authHref } from '@/lib/navigation';
import { useIsNativeShell } from '@/lib/native-bridge';
import { LegalFooterLinks } from '@/components/legal/legal-footer-links';
import { apiFetch } from '@/lib/api-client';

const emptySubscribe = () => () => {};

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = searchParams.get('next');
  const { setCurrentUser, setAuthMode, refreshWallets, showToast } = useApp();
  const { t } = useTranslation();
  const isNative = useIsNativeShell();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isPasskeyLoading, setIsPasskeyLoading] = useState(false);
  const webAuthnSupported = useSyncExternalStore(
    emptySubscribe,
    () => browserSupportsWebAuthn(),
    () => false
  );
  // Browser WebAuthn cannot run from the native https://localhost shell against rpId budget.lnf.gr.
  const hasWebAuthn = webAuthnSupported && !isNative;

  const handleAuthSuccess = async (user: {
    id: string;
    name: string;
    email: string;
    avatarUrl?: string | null;
  }) => {
    setAuthMode('normal');
    setCurrentUser({
      id: user.id,
      name: user.name,
      email: user.email,
      avatarUrl: user.avatarUrl ?? null,
    });
    await refreshWallets();
    showToast(interpolate(t('auth.welcomeBackUser'), { name: user.name }));
    router.push(safeNextPath(next));
  };

  const handleAuthSuccessRef = useRef(handleAuthSuccess);
  useEffect(() => {
    handleAuthSuccessRef.current = handleAuthSuccess;
  });

  useEffect(() => {
    if (isNative) return;
    let cancelled = false;

    const initAutofill = async () => {
      try {
        const isAutofillSupported = await browserSupportsWebAuthnAutofill();
        if (!isAutofillSupported || cancelled) return;

        const optsRes = await apiFetch('/api/auth/passkey/login/options', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
        });

        if (!optsRes.ok || cancelled) return;
        const optionsJSON = await optsRes.json();
        if (cancelled) return;

        const authResp = await startAuthentication({
          optionsJSON,
          useBrowserAutofill: true,
        });

        if (cancelled) return;

        const verifyRes = await apiFetch('/api/auth/passkey/login/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(authResp),
        });

        const verifyData = await verifyRes.json().catch(() => ({}));
        if (!verifyRes.ok || cancelled) return;

        await handleAuthSuccessRef.current(verifyData.user);
      } catch (err: unknown) {
        const errorName = (err as { name?: string })?.name;
        if (errorName === 'AbortError' || errorName === 'NotAllowedError') {
          return;
        }
      }
    };

    initAutofill();

    return () => {
      cancelled = true;
      WebAuthnAbortService.cancelCeremony();
    };
  }, [isNative]);

  const handlePasskeySignIn = async () => {
    setError(null);
    setIsPasskeyLoading(true);

    try {
      WebAuthnAbortService.cancelCeremony();

      const optsRes = await apiFetch('/api/auth/passkey/login/options', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });

      const optsData = await optsRes.json().catch(() => ({}));
      if (!optsRes.ok) {
        setError(translateApiError(optsData.error, optsRes.status, t));
        return;
      }

      const authResp = await startAuthentication({ optionsJSON: optsData });

      const verifyRes = await apiFetch('/api/auth/passkey/login/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(authResp),
      });

      const verifyData = await verifyRes.json().catch(() => ({}));
      if (!verifyRes.ok) {
        setError(translateApiError(verifyData.error, verifyRes.status, t));
        return;
      }

      await handleAuthSuccess(verifyData.user);
    } catch (err: unknown) {
      const errorName = (err as { name?: string })?.name;
      if (errorName === 'NotAllowedError') {
        return;
      }
      console.error('Passkey login error:', err);
      setError(t('auth.passkeyFailed'));
    } finally {
      setIsPasskeyLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!email || !email.includes('@')) {
      setError(t('auth.emailRequired'));
      return;
    }

    if (!password) {
      setError(t('auth.passwordRequired'));
      return;
    }

    try {
      setIsLoading(true);
      const res = await apiFetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ email, password }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(translateApiError(data.error, res.status, t));
        return;
      }

      await handleAuthSuccess(data.user);
    } catch (err) {
      console.error('Login submit error:', err);
      setError(t('errors.networkError'));
    } finally {
      setIsLoading(false);
    }
  };

  const handleBypassToMockMode = () => {
    setAuthMode('mock');
    showToast(t('auth.switchedToMock'));
    router.push('/');
  };

  const handleFillDemo = (demoEmail: string) => {
    setEmail(demoEmail);
    setPassword('password123');
    setError(null);
  };

  return (
    <div className="min-h-[85vh] flex items-center justify-center p-4 pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
      <div className="w-full max-w-md">
        {/* Brand Header */}
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center gap-3 group">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-indigo-600 via-indigo-500 to-sky-400 flex items-center justify-center text-white shadow-xl shadow-indigo-500/25 group-hover:scale-105 transition-transform">
              <Wallet className="w-6 h-6" />
            </div>
            <div className="text-left">
              <div className="flex items-center gap-1.5">
                <span className="text-2xl font-black tracking-tight text-zinc-900 dark:text-white">
                  Aura
                </span>
                <span className="text-xs font-bold uppercase tracking-wider px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/70 text-indigo-600 dark:text-indigo-400 border border-indigo-200/80 dark:border-indigo-800/60">
                  {t('brand.badge')}
                </span>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">
                {t('brand.subtitle')}
              </p>
            </div>
          </Link>
          <h1 className="mt-6 text-2xl font-extrabold tracking-tight text-zinc-900 dark:text-white">
            {t.auth.welcomeBack}
          </h1>
          <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400">
            {t.auth.loginSubtitle}
          </p>
        </div>

        {/* Login Card */}
        <div className="bg-white/80 dark:bg-zinc-900/80 backdrop-blur-xl border border-zinc-200/80 dark:border-zinc-800/80 rounded-3xl p-6 sm:p-8 shadow-xl shadow-zinc-900/5">
          {error && (
            <div className="mb-6 p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200/80 dark:border-rose-900/50 flex items-start gap-3 text-rose-700 dark:text-rose-400 text-xs sm:text-sm font-medium animate-in fade-in">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="email"
                className="block text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-400 mb-1.5"
              >
                {t.auth.email}
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-zinc-400">
                  <Mail className="w-4 h-4" />
                </div>
                <input
                  id="email"
                  type="email"
                  autoComplete="username webauthn"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('auth.emailPlaceholder')}
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-950/50 text-zinc-900 dark:text-white text-sm focus:outline-hidden focus:ring-2 focus:ring-indigo-500 transition-all placeholder:text-zinc-400"
                />
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-1.5">
                <label
                  htmlFor="password"
                  className="block text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-400"
                >
                  {t.auth.password}
                </label>
                <Link
                  href={authHref('forgot-password', next, { email: email.trim() || null })}
                  className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  {t('auth.forgotPasswordLink')}
                </Link>
              </div>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-zinc-400">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  id="password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-950/50 text-zinc-900 dark:text-white text-sm focus:outline-hidden focus:ring-2 focus:ring-indigo-500 transition-all placeholder:text-zinc-400"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoading || isPasskeyLoading}
              className="w-full mt-2 py-3 px-4 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 text-white font-bold text-sm shadow-md shadow-indigo-500/25 flex items-center justify-center gap-2 transition-all hover:scale-[1.01] active:scale-[0.99] cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed"
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{t.auth.signingIn}</span>
                </>
              ) : (
                <>
                  <span>{t.actions.signIn}</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {hasWebAuthn && (
            <div className="mt-4 space-y-4">
              <div className="relative flex items-center justify-center">
                <div className="absolute inset-0 flex items-center">
                  <div className="w-full border-t border-zinc-200/80 dark:border-zinc-800/80" />
                </div>
                <div className="relative px-3 bg-white/80 dark:bg-zinc-900/80 text-meta font-bold uppercase tracking-wider text-zinc-400">
                  {t('auth.orDivider')}
                </div>
              </div>

              <button
                type="button"
                onClick={handlePasskeySignIn}
                disabled={isLoading || isPasskeyLoading}
                className="w-full py-2.5 px-4 rounded-xl border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 text-zinc-800 dark:text-zinc-200 font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {isPasskeyLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-zinc-500" />
                    <span>{t('auth.passkeySigningIn')}</span>
                  </>
                ) : (
                  <>
                    <KeyRound className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
                    <span>{t('auth.signInWithPasskey')}</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Quick Demo Pre-fill helpers */}
          {!isNative && process.env.NODE_ENV !== 'production' && (
          <div className="mt-6 pt-5 border-t border-zinc-100 dark:border-zinc-800/80">
            <p className="text-meta font-bold uppercase tracking-wider text-zinc-400 text-center mb-2.5">
              {t('auth.quickTestAccounts')}
            </p>
            {/* i18n-ignore: demo persona accounts */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {/* i18n-ignore: demo persona name and email */}
              <button
                type="button"
                onClick={() => handleFillDemo('alex@example.com')}
                className="min-h-11 sm:min-h-0 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 text-left transition-colors text-xs text-zinc-700 dark:text-zinc-300"
              >
                <span className="font-semibold block break-words">Alex Johnson</span>
                <span className="text-meta text-zinc-400 block break-words">alex@example.com</span>
              </button>
              {/* i18n-ignore: demo persona name and email */}
              <button
                type="button"
                onClick={() => handleFillDemo('elena@example.com')}
                className="min-h-11 sm:min-h-0 px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/50 text-left transition-colors text-xs text-zinc-700 dark:text-zinc-300"
              >
                <span className="font-semibold block break-words">Elena Rostova</span>
                <span className="text-meta text-zinc-400 block break-words">elena@example.com</span>
              </button>
            </div>
          </div>
          )}

          <div className="mt-6 pt-5 border-t border-zinc-100 dark:border-zinc-800/80 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
            <span className="text-zinc-500">{t.auth.dontHaveAccount}</span>
            <Link
              href={authHref('register', next)}
              className="font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
            >
              {t.actions.register}
            </Link>
          </div>

          <LegalFooterLinks className="mt-4" />
        </div>

        {/* Dev Mode Simulator Bypass Shortcut (mock auth is disabled in production) */}
        {!isNative && process.env.NODE_ENV !== 'production' && (
        <div className="mt-6 text-center">
          <div className="inline-flex items-center gap-2 p-1.5 pr-3 rounded-full bg-amber-500/10 border border-amber-500/20 text-amber-700 dark:text-amber-400 text-xs">
            <div className="px-2 py-0.5 rounded-full bg-amber-500 text-zinc-950 font-black text-chip uppercase tracking-wider flex items-center gap-1">
              <Sparkles className="w-3 h-3" />
              {t('devMode.badge')}
            </div>
            <button
              type="button"
              onClick={handleBypassToMockMode}
              className="font-semibold hover:underline cursor-pointer flex items-center gap-1 text-left"
            >
              <span>{t.auth.switchToMock}</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        </div>
        )}
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
