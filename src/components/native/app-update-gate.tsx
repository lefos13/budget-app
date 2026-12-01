'use client';

import React, {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { ArrowUpCircle, Download, Wallet } from 'lucide-react';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { apiFetch } from '@/lib/api-client';
import {
  completeFlexibleAppUpdate,
  getAppBuildInfo,
  isNativeShell,
  registerAppStateChangeHandler,
  registerFlexibleUpdateDownloadedHandler,
  startNativeAppUpdate,
  type AppUpdateMode,
} from '@/lib/native-bridge';
import {
  dismissSoftUpdate as persistSoftUpdateDismissal,
  evaluateAppVersionPolicy,
  isSoftUpdateDismissed,
  type AppVersionEvaluation,
} from '@/lib/mobile-version';

/**
 * Two-tier update gate for the bundled mobile shell (issue #24).
 *
 * The first render is always OK, so SSR and the web are never blocked. Only inside the
 * native shell does an effect fetch the policy; every network or payload failure degrades
 * back to OK. A FORCE verdict replaces the whole app, a SOFT verdict shows a dismissible
 * banner inside the shell.
 */

const UPDATE_RECHECK_INTERVAL_MS = 30_000;

const OK_EVALUATION: AppVersionEvaluation = {
  status: 'OK',
  platform: 'web',
  installedVersionCode: 0,
  installedVersionName: '',
  minVersionCode: 0,
  latestVersionCode: 0,
  storeUrl: '',
};

interface AppUpdateContextValue {
  evaluation: AppVersionEvaluation;
  isSoftDismissed: boolean;
  isFlexibleReady: boolean;
  isStartingUpdate: boolean;
  storeFallbackNotice: boolean;
  dismissSoftUpdate: () => void;
  startForceUpdate: () => Promise<void>;
  startFlexibleUpdate: () => Promise<void>;
  restartForFlexibleUpdate: () => Promise<void>;
}

const AppUpdateContext = createContext<AppUpdateContextValue | null>(null);

export function useAppUpdate(): AppUpdateContextValue {
  const context = useContext(AppUpdateContext);
  if (!context) {
    throw new Error('useAppUpdate must be used inside AppUpdateGate');
  }
  return context;
}

export function AppUpdateGate({ children }: { children: React.ReactNode }) {
  const [evaluation, setEvaluation] = useState<AppVersionEvaluation>(OK_EVALUATION);
  const [dismissedVersionCode, setDismissedVersionCode] = useState<number | null>(null);
  const [isFlexibleReady, setFlexibleReady] = useState(false);
  const [isStartingUpdate, setStartingUpdate] = useState(false);
  const [storeFallbackNotice, setStoreFallbackNotice] = useState(false);
  const lastCheckRef = useRef(0);
  const checkInFlightRef = useRef(false);

  const applyEvaluation = useCallback((next: AppVersionEvaluation) => {
    setEvaluation(next);
    if (next.status === 'OK') {
      setDismissedVersionCode(null);
    } else {
      setDismissedVersionCode(
        isSoftUpdateDismissed(next.latestVersionCode) ? next.latestVersionCode : null
      );
    }
  }, []);

  const checkVersion = useCallback(
    async (force = false) => {
      if (!isNativeShell()) return;
      if (checkInFlightRef.current) return;

      const now = Date.now();
      if (!force && now - lastCheckRef.current < UPDATE_RECHECK_INTERVAL_MS) return;
      lastCheckRef.current = now;
      checkInFlightRef.current = true;

      try {
        const [buildInfo, response] = await Promise.all([
          getAppBuildInfo(),
          apiFetch('/api/mobile/version', { cache: 'no-store' }),
        ]);

        if (!response.ok) {
          applyEvaluation(OK_EVALUATION);
          return;
        }

        let payload: unknown;
        try {
          payload = await response.json();
        } catch {
          applyEvaluation(OK_EVALUATION);
          return;
        }

        applyEvaluation(evaluateAppVersionPolicy(buildInfo, payload));
      } catch {
        // Offline launch, bad JSON, blocked request: keep the app usable.
        applyEvaluation(OK_EVALUATION);
      } finally {
        checkInFlightRef.current = false;
      }
    },
    [applyEvaluation]
  );

  useEffect(() => {
    if (!isNativeShell()) return;

    const initialCheck = window.setTimeout(() => void checkVersion(true), 0);
    const onMaybeCheck = () => void checkVersion(false);
    const onForceCheck = () => void checkVersion(true);

    window.addEventListener('focus', onMaybeCheck);
    const unsubscribeAppState = registerAppStateChangeHandler((isActive) => {
      if (isActive) onMaybeCheck();
    });
    window.addEventListener('aura:recheck-app-version', onForceCheck);

    return () => {
      window.clearTimeout(initialCheck);
      window.removeEventListener('focus', onMaybeCheck);
      unsubscribeAppState();
      window.removeEventListener('aura:recheck-app-version', onForceCheck);
    };
  }, [checkVersion]);

  useEffect(() => registerFlexibleUpdateDownloadedHandler(() => setFlexibleReady(true)), []);

  const dismissSoftUpdate = useCallback(() => {
    persistSoftUpdateDismissal(evaluation.latestVersionCode);
    setDismissedVersionCode(evaluation.latestVersionCode);
  }, [evaluation.latestVersionCode]);

  const runUpdate = useCallback(
    async (mode: AppUpdateMode) => {
      setStartingUpdate(true);
      setStoreFallbackNotice(false);
      try {
        const result = await startNativeAppUpdate({ mode, storeUrl: evaluation.storeUrl });
        if (result.method !== 'play_in_app' || !result.started) {
          setStoreFallbackNotice(true);
        }
      } catch {
        setStoreFallbackNotice(true);
      } finally {
        setStartingUpdate(false);
      }
    },
    [evaluation.storeUrl]
  );

  const startForceUpdate = useCallback(() => runUpdate('IMMEDIATE'), [runUpdate]);
  const startFlexibleUpdate = useCallback(() => runUpdate('FLEXIBLE'), [runUpdate]);

  const restartForFlexibleUpdate = useCallback(async () => {
    await completeFlexibleAppUpdate();
    setFlexibleReady(false);
  }, []);

  const isSoftDismissed =
    dismissedVersionCode !== null && dismissedVersionCode === evaluation.latestVersionCode;

  const value: AppUpdateContextValue = {
    evaluation,
    isSoftDismissed,
    isFlexibleReady,
    isStartingUpdate,
    storeFallbackNotice,
    dismissSoftUpdate,
    startForceUpdate,
    startFlexibleUpdate,
    restartForFlexibleUpdate,
  };

  return (
    <AppUpdateContext.Provider value={value}>
      {evaluation.status === 'FORCE' ? <ForceUpdateScreen /> : children}
    </AppUpdateContext.Provider>
  );
}

function ForceUpdateScreen() {
  const {
    evaluation,
    isStartingUpdate,
    storeFallbackNotice,
    startForceUpdate,
  } = useAppUpdate();
  const { t, language } = useTranslation();

  const serverMessage =
    language === 'el' ? evaluation.forceMessageEl : evaluation.forceMessageEn;

  return (
    <div
      data-test="force-update-screen"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="force-update-title"
      className="fixed inset-0 z-[100] overflow-y-auto bg-zinc-50 dark:bg-zinc-950 pt-[max(2rem,env(safe-area-inset-top,0px))] pb-[max(2rem,env(safe-area-inset-bottom,0px))]"
    >
      <div className="min-h-full w-full max-w-md mx-auto px-5 flex flex-col items-center justify-center text-center gap-5">
        <div className="relative">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-indigo-600 to-sky-500 text-white flex items-center justify-center shadow-lg shadow-indigo-600/25">
            <Wallet className="w-8 h-8" aria-hidden="true" />
          </div>
          <span className="absolute -bottom-2 -right-2 w-8 h-8 rounded-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
            <ArrowUpCircle className="w-5 h-5" aria-hidden="true" />
          </span>
        </div>

        <div className="space-y-2">
          <h1
            id="force-update-title"
            className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100"
          >
            {t('appUpdate.forceTitle')}
          </h1>
          <p className="text-sm leading-6 text-zinc-600 dark:text-zinc-400">
            {serverMessage || t('appUpdate.forceSubtitle')}
          </p>
        </div>

        <span className="inline-flex flex-wrap max-w-full items-center justify-center gap-x-1.5 gap-y-0.5 rounded-2xl bg-zinc-200/70 dark:bg-zinc-800 px-3 py-1 text-xs font-medium text-zinc-700 dark:text-zinc-300">
          {interpolate(t('appUpdate.forceVersionMeta'), {
            current: String(evaluation.installedVersionCode),
            latest: String(evaluation.latestVersionCode),
          })
            .split(' · ')
            .map((part, i) => (
              <Fragment key={i}>
                {i > 0 && <span aria-hidden="true">·</span>}
                <span className="whitespace-nowrap">{part}</span>
              </Fragment>
            ))}
        </span>

        <button
          type="button"
          data-test="force-update-cta"
          onClick={() => void startForceUpdate()}
          disabled={isStartingUpdate}
          className="w-full min-h-11 inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 transition hover:bg-indigo-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-70 dark:focus-visible:ring-offset-zinc-950"
        >
          <Download className="w-5 h-5" aria-hidden="true" />
          {isStartingUpdate ? t('appUpdate.updating') : t('appUpdate.forceAction')}
        </button>

        {storeFallbackNotice && (
          <p role="status" className="text-xs leading-5 text-zinc-500 dark:text-zinc-400">
            {t('appUpdate.storeFallbackNotice')}
          </p>
        )}
      </div>
    </div>
  );
}
