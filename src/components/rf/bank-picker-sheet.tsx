'use client';

import React, { useMemo, useState } from 'react';
import { clsx } from 'clsx';
import { Building2, Check, ChevronDown, Copy, ExternalLink, Globe } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { formatCurrency } from '@/lib/formatters';
import { GREEK_BANKS, bankMonogram, findGreekBank, matchInstalledBanks, type GreekBank } from '@/lib/greek-banks';
import type { UpcomingPayment } from '@/lib/upcoming-payments';

export type BankPickMode = 'app' | 'web' | 'copy';

export interface BankPickChoice {
  bank: GreekBank | null;
  /** The installed package that matched, so the launch targets the app actually present. */
  matchedPackage?: string | null;
  mode: BankPickMode;
  remember: boolean;
}

interface BankPickerSheetProps {
  payment: Pick<UpcomingPayment, 'key' | 'title' | 'amount' | 'rfCode'> & { currency: string };
  installedPackages: readonly string[];
  preferredBankId: string | null;
  stacked?: boolean;
  onClose: () => void;
  onChoose: (choice: BankPickChoice) => void;
}

/**
 * The "Πληρωμή σε τράπεζα" picker: installed apps first, then every bank's web banking as a
 * fallback. Nothing launches until the household picks a bank, and the RF code is copied before any
 * app or website opens. The sheet is a stacked Dialog when opened from a payment detail.
 */
export function BankPickerSheet({
  payment,
  installedPackages,
  preferredBankId,
  stacked = false,
  onClose,
  onChoose,
}: BankPickerSheetProps) {
  const { t, language } = useTranslation();
  const [remember, setRemember] = useState(Boolean(preferredBankId));
  const installed = useMemo(() => matchInstalledBanks([...installedPackages]), [installedPackages]);
  const preferred = preferredBankId ? findGreekBank(preferredBankId) : null;
  const bankName = (bank: GreekBank) => (language === 'el' ? bank.nameEl : bank.nameEn);

  return (
    <Dialog
      onClose={onClose}
      size="md"
      stacked={stacked}
      title={t('bankPay.title')}
      description={t('bankPay.description')}
      icon={
        <div className="w-10 h-10 rounded-xl flex items-center justify-center border bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800/50">
          <Building2 className="w-5 h-5" aria-hidden="true" />
        </div>
      }
      footer={
        <button
          type="button"
          data-test="bank-copy-only"
          onClick={() => onChoose({ bank: null, mode: 'copy', remember })}
          className="min-h-11 w-full rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <Copy className="w-4 h-4" aria-hidden="true" />
          {t('bankPay.copyOnly')}
        </button>
      }
    >
      <div data-test="bank-picker-sheet" className="space-y-4">
        <div className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/40 px-3 py-2.5">
          <p className="text-xs font-semibold text-zinc-500 dark:text-zinc-400">
            {interpolate(t('bankPay.payAmount'), {
              amount: formatCurrency(payment.amount, payment.currency),
              title: payment.title,
            })}
          </p>
        </div>

        {installed.length > 0 ? (
          <section className="space-y-2" aria-labelledby="bank-picker-installed">
            <h3 id="bank-picker-installed" className="text-xs font-bold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              {t('bankPay.installedTitle')}
            </h3>
            <div className="space-y-2">
              {installed.map(({ bank, matchedPackage }) => (
                <button
                  key={bank.id}
                  type="button"
                  data-test={`bank-option-${bank.id}`}
                  onClick={() => onChoose({ bank, matchedPackage, mode: 'app', remember })}
                  className="min-h-11 w-full flex items-center gap-3 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:bg-zinc-50 dark:hover:bg-zinc-800 px-3 py-2 text-left transition-colors cursor-pointer"
                >
                  <span
                    className={clsx(
                      'size-9 shrink-0 rounded-xl flex items-center justify-center text-[11px] font-black tracking-tight',
                      bank.accentClass
                    )}
                    aria-hidden="true"
                  >
                    {bankMonogram(bank, language)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-zinc-900 dark:text-white break-words">
                      {bankName(bank)}
                    </span>
                  </span>
                  {preferred?.id === bank.id && (
                    <span
                      data-test="bank-preferred-badge"
                      className="shrink-0 inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200/70 dark:border-emerald-900/60 px-2 py-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300"
                    >
                      <Check className="w-3 h-3" aria-hidden="true" />
                      {t('bankPay.preferredBadge')}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </section>
        ) : (
          <div
            data-test="bank-picker-empty"
            className="rounded-2xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2.5 flex items-start gap-2"
          >
            <Building2 className="w-4 h-4 shrink-0 mt-0.5 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            <p className="text-xs font-medium text-amber-800 dark:text-amber-200 leading-relaxed">
              {t('bankPay.noInstalledApps')}
            </p>
          </div>
        )}

        <details className="group rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 overflow-hidden">
          <summary className="min-h-11 flex items-center gap-2 px-3 py-2.5 cursor-pointer text-sm font-semibold text-zinc-800 dark:text-zinc-100 select-none">
            <Globe className="w-4 h-4 shrink-0 text-zinc-500 dark:text-zinc-400" aria-hidden="true" />
            {t('bankPay.openWebsite')}
            <ChevronDown className="w-4 h-4 shrink-0 text-zinc-400 ml-auto transition-transform group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="border-t border-zinc-100 dark:border-zinc-800 p-2 space-y-1.5">
            <p className="px-1 text-xs text-zinc-500 dark:text-zinc-400">{t('bankPay.websiteHint')}</p>
            {GREEK_BANKS.map((bank) => (
              <button
                key={bank.id}
                type="button"
                data-test={`bank-web-${bank.id}`}
                onClick={() => onChoose({ bank, mode: 'web', remember: false })}
                className="min-h-11 w-full flex items-center gap-2.5 rounded-xl px-2 py-2 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <span
                  className={clsx(
                    'size-8 shrink-0 rounded-lg flex items-center justify-center text-[11px] font-black tracking-tight',
                    bank.accentClass
                  )}
                  aria-hidden="true"
                >
                  {bankMonogram(bank, language)}
                </span>
                <span className="min-w-0 flex-1 text-sm font-medium text-zinc-900 dark:text-zinc-100 break-words">
                  {bankName(bank)}
                </span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
              </button>
            ))}
          </div>
        </details>

        <label data-test="bank-picker-remember-label" className="min-h-11 w-full flex items-center gap-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/60 dark:bg-zinc-950/40 px-3 py-2 cursor-pointer">
          <input
            type="checkbox"
            data-test="bank-picker-remember"
            checked={remember}
            onChange={(event) => setRemember(event.target.checked)}
            className="size-4 shrink-0 rounded border-zinc-300 dark:border-zinc-600 accent-indigo-600 dark:accent-indigo-400 focus:ring-indigo-500"
          />
          <span className="text-sm font-medium text-zinc-700 dark:text-zinc-300">{t('bankPay.remember')}</span>
        </label>
      </div>
    </Dialog>
  );
}
