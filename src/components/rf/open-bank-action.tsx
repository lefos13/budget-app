'use client';

import React, { useEffect, useState } from 'react';
import { clsx } from 'clsx';
import { Landmark, Loader2 } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { copyToClipboard } from '@/lib/clipboard';
import { normalizeRfCode } from '@/lib/rf-code';
import {
  GREEK_BANKS,
  findGreekBank,
  matchInstalledBanks,
  readPreferredBankId,
  saveBankReturnIntent,
  savePreferredBankId,
  type GreekBank,
} from '@/lib/greek-banks';
import { launchBankApp, listInstalledBanks } from '@/lib/native-bridge';
import type { UpcomingPayment } from '@/lib/upcoming-payments';
import { BankPickerSheet, type BankPickChoice } from './bank-picker-sheet';

const ALL_BANK_PACKAGES = GREEK_BANKS.flatMap((bank) => [...bank.packages]);

interface OpenBankButtonProps {
  payment: Pick<UpcomingPayment, 'key' | 'title' | 'amount' | 'rfCode'> & { currency: string };
  variant?: 'compact' | 'secondary';
  showChangeBank?: boolean;
  stackedModal?: boolean;
  className?: string;
}

/**
 * "Πληρωμή σε τράπεζα": copy the payment's normalized RF code, then open the bank's app (or its web
 * banking when no app is installed). This is deliberately not Εξόφληση: paying in the bank does not
 * settle the bill, and the return prompt asks the household before anything is marked paid.
 */
export function OpenBankButton({
  payment,
  variant = 'secondary',
  showChangeBank = false,
  stackedModal = false,
  className,
}: OpenBankButtonProps) {
  const { t, language } = useTranslation();
  const { showToast, dismissToast } = useApp();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [installedPackages, setInstalledPackages] = useState<string[]>([]);
  const [preferredId, setPreferredId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Read the preference after mount: localStorage is unavailable during SSR, and reading it in the
  // initial state would make the server and client markup disagree.
  useEffect(() => {
    const timer = setTimeout(() => setPreferredId(readPreferredBankId()), 0);
    return () => clearTimeout(timer);
  }, []);

  if (!payment.rfCode) return null;

  const preferred = preferredId ? findGreekBank(preferredId) : null;
  const bankName = (bank: GreekBank) => (language === 'el' ? bank.nameEl : bank.nameEn);

  const saveReturn = (bank: GreekBank | null) => {
    if (!payment.rfCode) return;
    saveBankReturnIntent({
      paymentKey: payment.key,
      paymentTitle: payment.title,
      amount: payment.amount,
      currency: payment.currency,
      bankId: bank?.id ?? null,
      bankName: bank ? bankName(bank) : null,
      launchedAtMs: Date.now(),
    });
  };

  /* Launch a selected installed app; if Android refuses, fall back to the bank's web banking. */
  const launchInApp = async (bank: GreekBank, remember: boolean, matchedPackage?: string | null) => {
    if (!payment.rfCode) return;
    setBusy(true);
    try {
      const rfCode = normalizeRfCode(payment.rfCode);
      const result = await launchBankApp({
        packageName: matchedPackage ?? bank.packages[0] ?? null,
        rfCode,
        bankId: bank.id,
      });
      saveReturn(bank);
      if (remember) {
        savePreferredBankId(bank.id);
        setPreferredId(bank.id);
      }
      if (result.launched) {
        showToast(interpolate(t('bankPay.rfCopiedLaunched'), { bank: language === 'el' ? bank.nameGenitiveEl : bank.nameEn }));
      } else {
        const opened =
          typeof window !== 'undefined'
            ? Boolean(window.open(bank.webUrl, '_blank', 'noopener,noreferrer'))
            : false;
        showToast(opened ? t('bankPay.openWebToast') : t('bankPay.launchFailed'));
      }
    } finally {
      setBusy(false);
    }
  };

  /* Web banking / copy-only: the popup opens inside the click, then the code is copied. */
  const handleChoice = (choice: BankPickChoice) => {
    if (!payment.rfCode) return;
    setPickerOpen(false);
    const { bank, mode, remember, matchedPackage } = choice;

    if (mode === 'app' && bank) {
      void launchInApp(bank, remember, matchedPackage);
      return;
    }

    const popup = mode === 'web' && bank && typeof window !== 'undefined'
      ? window.open(bank.webUrl, '_blank', 'noopener,noreferrer')
      : null;

    setBusy(true);
    void (async () => {
      try {
        const rfCode = normalizeRfCode(payment.rfCode ?? '');
        const copied = await copyToClipboard(rfCode);
        // Record the attempt and the clipboard write through the same bridge the native build uses.
        await launchBankApp({ packageName: null, rfCode, bankId: bank?.id ?? null });
        saveReturn(bank);
        if (remember && bank) {
          savePreferredBankId(bank.id);
          setPreferredId(bank.id);
        }
        if (mode === 'web' && bank) {
          showToast(popup ? t('bankPay.openWebToast') : copied ? t('bankPay.copiedToast') : t('bankPay.launchFailed'));
        } else {
          showToast(copied ? t('bankPay.copiedToast') : t('bankPay.launchFailed'));
        }
      } finally {
        setBusy(false);
      }
    })();
  };

  const refreshPicker = async () => {
    setBusy(true);
    try {
      const installed = await listInstalledBanks(ALL_BANK_PACKAGES);
      setInstalledPackages(installed);
      setPreferredId(readPreferredBankId());
      dismissToast();
      setPickerOpen(true);
    } finally {
      setBusy(false);
    }
  };

  const handleOpen = async () => {
    if (busy || !payment.rfCode) return;
    setBusy(true);
    let openPicker = true;
    try {
      const installed = await listInstalledBanks(ALL_BANK_PACKAGES);
      const saved = readPreferredBankId();
      setInstalledPackages(installed);
      setPreferredId(saved);
      const savedBank = saved ? findGreekBank(saved) : null;
      const savedMatch = savedBank
        ? matchInstalledBanks(installed).find((match) => match.bank.id === savedBank.id)
        : undefined;
      if (savedBank && savedMatch) {
        // A remembered bank that is still installed goes straight to its app.
        openPicker = false;
        await launchInApp(savedBank, false, savedMatch.matchedPackage);
      }
    } finally {
      setBusy(false);
      if (openPicker) {
        dismissToast();
        setPickerOpen(true);
      }
    }
  };

  const isCompact = variant === 'compact';
  const label = isCompact ? interpolate(t('bankPay.compactAria'), { title: payment.title }) : t('bankPay.actionLabel');

  return (
    <>
      <button
        type="button"
        data-test={isCompact ? 'payment-open-bank' : 'payment-detail-open-bank'}
        aria-label={label}
        title={isCompact ? label : undefined}
        onClick={() => void handleOpen()}
        disabled={busy}
        className={clsx(
          'transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed',
          isCompact
            ? 'shrink-0 inline-flex items-center justify-center size-11 sm:size-8 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-950/70'
            : 'min-h-12 w-full rounded-2xl border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-zinc-900 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-950/40 text-sm font-bold inline-flex items-center justify-center gap-2',
          className
        )}
      >
        {busy ? (
          <Loader2 className={clsx('animate-spin', isCompact ? 'w-4 h-4' : 'w-4 h-4')} aria-hidden="true" />
        ) : (
          <Landmark className={clsx(isCompact ? 'w-4 h-4' : 'w-4 h-4')} aria-hidden="true" />
        )}
        {!isCompact && <span>{t('bankPay.actionLabel')}</span>}
      </button>

      {!isCompact && showChangeBank && preferred && (
        <button
          type="button"
          data-test="change-bank-btn"
          onClick={() => void refreshPicker()}
          disabled={busy}
          className="min-h-11 w-full text-xs font-semibold text-indigo-700 dark:text-indigo-300 underline underline-offset-2 hover:no-underline cursor-pointer disabled:opacity-60"
        >
          {t('bankPay.changeBank')}
        </button>
      )}

      {pickerOpen && (
        <BankPickerSheet
          payment={payment}
          installedPackages={installedPackages}
          preferredBankId={preferredId}
          stacked={stackedModal}
          onClose={() => setPickerOpen(false)}
          onChoose={handleChoice}
        />
      )}
    </>
  );
}
