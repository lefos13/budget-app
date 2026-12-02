'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Bell, Check, Loader2, ShieldCheck } from 'lucide-react';
import { clsx } from 'clsx';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import {
  getAppBuildInfo,
  getPaymentCaptureStatus,
  openNotificationAccessSettings,
  registerAppStateChangeHandler,
  setPaymentCaptureConfig,
  useIsNativeShell,
  type NativeFlavor,
} from '@/lib/native-bridge';
import {
  CAPTURE_APP_CATALOG,
  countSelectedCaptureApps,
  isCaptureAppSelected,
  selectAllCapturePackages,
  shouldShowPaymentCaptureSettings,
  toggleCaptureApp,
  type CaptureAppInfo,
  type PaymentCaptureStatus,
} from '@/lib/payment-capture';
import { NotificationDisclosureDialog } from '@/components/profile/notification-disclosure-dialog';

/**
 * Profile card for on-device notification capture.
 *
 * Visible only on the Android `full` flavor; web and the Play Store flavor never render it. The
 * switch explains the Prominent Disclosure before requesting Android Notification Access, and the
 * allowlist only shows the banking/wallet apps from the shared catalog.
 */
export function PaymentCaptureSettingsCard() {
  const { authMode, showToast } = useApp();
  const { t, language } = useTranslation();
  const isNative = useIsNativeShell();

  const [resolvedFlavor, setResolvedFlavor] = useState<NativeFlavor | null>(null);
  const [status, setStatus] = useState<PaymentCaptureStatus | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [disclosureOpen, setDisclosureOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const flavor: NativeFlavor = isNative ? (resolvedFlavor ?? 'web') : 'web';
  const canShow = shouldShowPaymentCaptureSettings({ isNative, flavor, authMode });

  const refresh = useCallback(async () => {
    try {
      const next = await getPaymentCaptureStatus();
      setStatus(next);
    } catch {
      // A missing bridge simply leaves the card hidden; it never breaks the profile page.
    }
  }, []);

  useEffect(() => {
    if (!isNative) return;
    let cancelled = false;
    void getAppBuildInfo()
      .then((info) => {
        if (!cancelled) setResolvedFlavor(info.flavor);
      })
      .catch(() => {
        if (!cancelled) setResolvedFlavor('play');
      });
    return () => {
      cancelled = true;
    };
  }, [isNative]);

  useEffect(() => {
    if (!canShow) return;
    let cancelled = false;
    void getPaymentCaptureStatus()
      .then((next) => {
        if (!cancelled) setStatus(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [canShow]);

  // Returning from Android Notification Access must refresh `permissionGranted` immediately.
  useEffect(() => {
    if (!canShow) return;
    return registerAppStateChangeHandler((isActive) => {
      if (isActive) void refresh();
    });
  }, [canShow, refresh]);

  const applyConfig = async (options: {
    enabled?: boolean;
    disclosureAccepted?: boolean;
    allowedPackages?: string[];
  }): Promise<PaymentCaptureStatus | null> => {
    setIsBusy(true);
    setError(null);
    try {
      const next = await setPaymentCaptureConfig(options);
      setStatus(next);
      return next;
    } catch {
      setError(t('paymentCapture.updateFailedToast'));
      return null;
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggle = async () => {
    if (!status || isBusy) return;

    if (status.enabled) {
      const next = await applyConfig({ enabled: false });
      if (next) showToast(t('paymentCapture.disabledToast'));
      return;
    }

    if (!status.disclosureAccepted || !status.permissionGranted) {
      setDisclosureOpen(true);
      return;
    }

    const next = await applyConfig({ enabled: true });
    if (next) showToast(t('paymentCapture.enabledToast'));
  };

  const handleDisclosureAccept = async () => {
    setDisclosureOpen(false);
    const next = await applyConfig({ enabled: true, disclosureAccepted: true });
    if (!next) return;
    if (next.permissionGranted) showToast(t('paymentCapture.enabledToast'));
    const result = await openNotificationAccessSettings();
    if (!result.opened) setError(t('paymentCapture.updateFailedToast'));
    void refresh();
  };

  const handleOpenSettings = async () => {
    const result = await openNotificationAccessSettings();
    if (!result.opened) setError(t('paymentCapture.updateFailedToast'));
    else void refresh();
  };

  const handleToggleApp = async (app: CaptureAppInfo, checked: boolean) => {
    if (!status) return;
    const allowedPackages = toggleCaptureApp(app, status.allowedPackages, checked);
    setStatus({ ...status, allowedPackages });
    await applyConfig({ allowedPackages });
  };

  const handleSelectAll = async () => {
    if (!status) return;
    const allowedPackages = selectAllCapturePackages();
    setStatus({ ...status, allowedPackages });
    await applyConfig({ allowedPackages });
  };

  const handleClearAll = async () => {
    if (!status) return;
    setStatus({ ...status, allowedPackages: [] });
    await applyConfig({ allowedPackages: [] });
  };

  if (!canShow || !status?.supported) return null;

  const permissionMissing = (status.disclosureAccepted || status.enabled) && !status.permissionGranted;
  const allSelected = countSelectedCaptureApps(status.allowedPackages) === CAPTURE_APP_CATALOG.length;
  const noneSelected = status.allowedPackages.length === 0;
  const statusTone = permissionMissing ? 'permission' : status.enabled ? 'active' : 'off';

  return (
    <>
      <section
        id="payment-capture"
        aria-labelledby="profile-payment-capture-title"
        data-test="payment-capture-card"
        className="rounded-3xl p-6 sm:p-8 shadow-sm border border-zinc-200/80 dark:border-zinc-800/80 bg-white dark:bg-zinc-900 space-y-5"
      >
        <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 sm:gap-y-1">
          <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-100 dark:border-indigo-900/50 flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
            <Bell className="w-5 h-5" aria-hidden="true" />
          </div>
          <h2
            id="profile-payment-capture-title"
            className="min-w-0 text-base font-bold text-zinc-900 dark:text-white flex flex-col items-start gap-1.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2"
          >
            <span>{t('paymentCapture.title')}</span>
            <span
              data-test="payment-capture-status"
              className={clsx(
                'inline-flex w-fit items-center gap-1 px-2 py-0.5 rounded-full text-chip font-semibold border whitespace-nowrap',
                statusTone === 'active' &&
                  'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300 border-emerald-200/80 dark:border-emerald-800/60',
                statusTone === 'permission' &&
                  'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200/80 dark:border-amber-800/60',
                statusTone === 'off' &&
                  'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300 border-zinc-200/80 dark:border-zinc-700/80'
              )}
            >
              {statusTone === 'active' ? <ShieldCheck className="w-3 h-3" aria-hidden="true" /> : null}
              <span>
                {statusTone === 'active'
                  ? t('paymentCapture.statusActive')
                  : statusTone === 'permission'
                    ? t('paymentCapture.statusPermissionNeeded')
                    : t('paymentCapture.statusOff')}
              </span>
            </span>
          </h2>

          <button
            type="button"
            role="switch"
            aria-checked={status.enabled}
            aria-label={t('paymentCapture.toggleLabel')}
            data-test="payment-capture-toggle"
            onClick={() => void handleToggle()}
            disabled={isBusy}
            className="relative inline-flex min-h-11 min-w-12 items-center justify-center shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            <span
              className={clsx(
                'relative flex h-7 w-12 items-center rounded-full transition-colors duration-200',
                status.enabled ? 'bg-indigo-600' : 'bg-zinc-300 dark:bg-zinc-700'
              )}
            >
              <span
                className={clsx(
                  'inline-flex h-5 w-5 items-center justify-center rounded-full bg-white shadow-sm transition-transform duration-200',
                  status.enabled ? 'translate-x-6' : 'translate-x-1'
                )}
              >
                {isBusy ? (
                  <Loader2 className="w-3 h-3 text-indigo-600 animate-spin" aria-hidden="true" />
                ) : null}
              </span>
            </span>
          </button>

          <p className="col-span-3 sm:col-start-2 sm:col-span-2 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed text-pretty">
            {t('paymentCapture.subtitle')}
          </p>
        </div>

        {permissionMissing && (
          <div
            data-test="payment-capture-permission-banner"
            className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-900/50 p-3.5 space-y-2.5"
          >
            <p className="flex gap-2 text-xs font-medium text-amber-800 dark:text-amber-200 text-pretty">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{t('paymentCapture.permissionBanner')}</span>
            </p>
            <button
              type="button"
              data-test="payment-capture-open-settings"
              onClick={() => void handleOpenSettings()}
              className="inline-flex min-h-11 items-center rounded-xl bg-amber-700 px-3.5 text-xs font-semibold text-white hover:bg-amber-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900 cursor-pointer"
            >
              {t('paymentCapture.openSettings')}
            </button>
          </div>
        )}

        {error && (
          <p
            role="alert"
            data-test="payment-capture-error"
            className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200/80 dark:border-rose-900/50 text-xs font-medium text-rose-700 dark:text-rose-300 text-pretty"
          >
            {error}
          </p>
        )}

        <div data-test="payment-capture-allowlist" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                {t('paymentCapture.allowlistTitle')}
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 text-pretty">
                {t('paymentCapture.allowlistSubtitle')}
              </p>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-test="capture-allowlist-all"
                onClick={() => void handleSelectAll()}
                disabled={isBusy || allSelected}
                className="inline-flex min-h-11 items-center px-2.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-300 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:text-zinc-400 dark:disabled:text-zinc-600 disabled:cursor-not-allowed cursor-pointer"
              >
                {t('paymentCapture.selectAll')}
              </button>
              <button
                type="button"
                data-test="capture-allowlist-clear"
                onClick={() => void handleClearAll()}
                disabled={isBusy || noneSelected}
                className="inline-flex min-h-11 items-center px-2.5 text-xs font-semibold text-zinc-600 dark:text-zinc-300 hover:text-zinc-800 dark:hover:text-zinc-100 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:text-zinc-400 dark:disabled:text-zinc-600 disabled:cursor-not-allowed cursor-pointer"
              >
                {t('paymentCapture.clear')}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {CAPTURE_APP_CATALOG.map((app) => {
              const checked = isCaptureAppSelected(app, status.allowedPackages);
              const installed = app.packages.some((packageName) =>
                status.installedPackages.includes(packageName)
              );
              const name = language === 'el' ? app.nameEl : app.nameEn;
              const monogram = language === 'el' ? app.shortLabelEl : app.shortLabelEn;
              return (
                <label
                  key={app.id}
                  data-test={`capture-app-label-${app.id}`}
                  className="min-h-[60px] flex items-center gap-3 rounded-2xl border border-zinc-200/80 dark:border-zinc-800/80 p-3 cursor-pointer [@media(hover:hover)]:hover:bg-zinc-50 dark:[@media(hover:hover)]:hover:bg-zinc-800/40 [&:has(:focus-visible)]:ring-2 [&:has(:focus-visible)]:ring-indigo-500"
                >
                  <span className="relative inline-flex shrink-0 items-center justify-center">
                    <input
                      type="checkbox"
                      data-test={`capture-app-${app.id}`}
                      checked={checked}
                      disabled={isBusy}
                      onChange={(event) => void handleToggleApp(app, event.target.checked)}
                      className="appearance-none size-[18px] shrink-0 rounded-md border border-zinc-300 dark:border-zinc-600 bg-white dark:bg-zinc-800 checked:bg-indigo-600 checked:border-indigo-600 dark:checked:bg-indigo-600 dark:checked:border-indigo-500 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                    {checked && (
                      <Check className="pointer-events-none absolute size-3 text-white stroke-[3]" aria-hidden="true" />
                    )}
                  </span>
                  <span
                    className={clsx(
                      'flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-[10px] font-bold',
                      app.accentClass
                    )}
                    aria-hidden="true"
                  >
                    {monogram}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-zinc-900 dark:text-zinc-100 break-words">
                      {name}
                    </span>
                    {installed && (
                      <span className="block text-[11px] text-zinc-500 dark:text-zinc-400">
                        {t('paymentCapture.installed')}
                      </span>
                    )}
                  </span>
                </label>
              );
            })}
          </div>

          {status.enabled && status.allowedPackages.length === 0 && (
            <p
              data-test="payment-capture-no-apps"
              className="rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-900/50 p-3 text-xs font-medium text-amber-800 dark:text-amber-200 text-pretty"
            >
              {t('paymentCapture.noAppsHint')}
            </p>
          )}
        </div>
      </section>

      {disclosureOpen && (
        <NotificationDisclosureDialog
          onClose={() => setDisclosureOpen(false)}
          onAccept={() => void handleDisclosureAccept()}
        />
      )}
    </>
  );
}
