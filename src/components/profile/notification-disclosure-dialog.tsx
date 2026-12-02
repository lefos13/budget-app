'use client';

import React from 'react';
import { BellRing, ShieldCheck, SlidersHorizontal, Smartphone } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { useTranslation } from '@/context/LanguageContext';

interface NotificationDisclosureDialogProps {
  onClose: () => void;
  onAccept: () => void;
}

/**
 * Bilingual Prominent Disclosure shown before Android Notification Access is requested.
 *
 * It names the monitored apps, states that parsing and matching stay on the device, and makes the
 * review/disable controls explicit — the wording Play's Prominent Disclosure policy expects.
 */
export function NotificationDisclosureDialog({
  onClose,
  onAccept,
}: NotificationDisclosureDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      onClose={onClose}
      title={t('paymentCapture.disclosureTitle')}
      description={t('paymentCapture.disclosureSubtitle')}
      icon={
        <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-100 dark:border-indigo-900/50 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
          <BellRing className="w-5 h-5" aria-hidden="true" />
        </div>
      }
      size="md"
      fitVisualViewport
      dismissible
      footer={
        <div className="flex w-full flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            data-test="disclosure-decline"
            onClick={onClose}
            className="min-h-11 whitespace-nowrap rounded-2xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 px-4 py-2.5 text-sm font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900 cursor-pointer"
          >
            {t('paymentCapture.disclosureDecline')}
          </button>
          <button
            type="button"
            data-test="disclosure-accept"
            onClick={onAccept}
            className="min-h-11 whitespace-nowrap rounded-2xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-900 cursor-pointer"
          >
            {t('paymentCapture.disclosureAccept')}
          </button>
        </div>
      }
    >
      <ul data-test="notification-disclosure-dialog" className="space-y-2.5 pb-2">
        <li className="flex gap-3">
          <span className="mt-0.5 flex w-8 h-8 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300">
            <Smartphone className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-zinc-900 dark:text-white">
              {t('paymentCapture.disclosureMonitoredTitle')}
            </p>
            <p className="mt-0.5 text-xs leading-snug text-zinc-600 dark:text-zinc-300 text-pretty">
              {t('paymentCapture.disclosureMonitoredBody')}
            </p>
          </div>
        </li>
        <li className="flex gap-3">
          <span className="mt-0.5 flex w-8 h-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-300">
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-zinc-900 dark:text-white">
              {t('paymentCapture.disclosurePrivacyTitle')}
            </p>
            <p className="mt-0.5 text-xs leading-snug text-zinc-600 dark:text-zinc-300 text-pretty">
              {t('paymentCapture.disclosurePrivacyBody')}
            </p>
          </div>
        </li>
        <li className="flex gap-3">
          <span className="mt-0.5 flex w-8 h-8 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-300">
            <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-zinc-900 dark:text-white">
              {t('paymentCapture.disclosureControlTitle')}
            </p>
            <p className="mt-0.5 text-xs leading-snug text-zinc-600 dark:text-zinc-300 text-pretty">
              {t('paymentCapture.disclosureControlBody')}
            </p>
          </div>
        </li>
      </ul>
    </Dialog>
  );
}
