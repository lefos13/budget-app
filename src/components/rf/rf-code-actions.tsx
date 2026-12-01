'use client';

import React, { useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { Check, Copy, QrCode } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { Dialog } from '@/components/ui/dialog';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { copyToClipboard } from '@/lib/clipboard';
import { formatRfCode } from '@/lib/rf-code';

const COPIED_RESET_MS = 1800;

/*
 * The formatted RF code in its canonical 4-character groups. Each group is `whitespace-nowrap`,
 * so a narrow container can only break *between* groups, never inside one (and never strands a
 * lone trailing digit). The literal spaces keep `textContent` identical to `formatRfCode()`.
 */
export function FormattedRfCode({
  rfCode,
  className,
  'data-test': dataTest,
}: {
  rfCode: string;
  className?: string;
  'data-test'?: string;
}) {
  const groups = formatRfCode(rfCode).split(' ');
  return (
    <span data-test={dataTest} className={clsx('select-all font-mono', className)}>
      {groups.map((group, index) => (
        <React.Fragment key={`${group}-${index}`}>
          {index > 0 && ' '}
          <span className="whitespace-nowrap">{group}</span>
        </React.Fragment>
      ))}
    </span>
  );
}

/** 1-tap copy of the normalized RF code (what a banking app accepts), with honest feedback. */
export function RfCodeCopyButton({
  rfCode,
  compact = false,
  className,
}: {
  rfCode: string;
  /** Icon only (44px touch target) for a payment row; labelled button elsewhere. */
  compact?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    []
  );

  const handleCopy = async () => {
    if (!(await copyToClipboard(rfCode))) return;
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), COPIED_RESET_MS);
  };

  const label = interpolate(t('rfCode.copyAria'), { code: formatRfCode(rfCode) });
  const Icon = copied ? Check : Copy;

  return (
    <button
      type="button"
      onClick={handleCopy}
      data-test="rf-code-copy"
      aria-label={label}
      title={label}
      className={clsx(
        'shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border font-bold transition-colors cursor-pointer',
        copied
          ? 'border-emerald-300 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300'
          : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800',
        compact ? 'size-11 sm:size-8' : 'min-h-11 py-2.5 px-3 text-xs',
        className
      )}
    >
      <Icon className="w-4 h-4" aria-hidden="true" />
      {!compact && <span>{copied ? t('rfCode.copied') : t('rfCode.copy')}</span>}
    </button>
  );
}

/** On-screen RF QR code, for paying from a banking app on another device. */
export function RfQrSheet({
  rfCode,
  title,
  onClose,
}: {
  rfCode: string;
  title: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      onClose={onClose}
      size="sm"
      stacked
      title={t('rfCode.qrTitle')}
      description={interpolate(t('rfCode.qrDescription'), { title })}
      icon={
        <div className="w-10 h-10 rounded-xl flex items-center justify-center border bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800/50">
          <QrCode className="w-5 h-5" aria-hidden="true" />
        </div>
      }
      footer={<RfCodeCopyButton rfCode={rfCode} className="w-full" />}
    >
      <div className="flex flex-col items-center gap-3">
        <div className="rounded-2xl bg-white p-3 border border-zinc-200 dark:border-zinc-800 shadow-xs">
          <QRCodeSVG
            value={rfCode}
            size={200}
            level="M"
            marginSize={1}
            bgColor="#ffffff"
            fgColor="#18181b"
            title={t('rfCode.qrTitle')}
            data-test="rf-code-qr-svg"
            className="max-w-full h-auto"
          />
        </div>
        <FormattedRfCode
          rfCode={rfCode}
          data-test="rf-code-qr-code"
          className="text-sm text-center text-zinc-900 dark:text-white leading-relaxed"
        />
        <p className="text-xs text-center text-zinc-500 dark:text-zinc-400 leading-relaxed">{t('rfCode.qrHint')}</p>
      </div>
    </Dialog>
  );
}

/** Icon button that opens the QR sheet; the sheet itself is rendered beside its trigger. */
export function RfQrButton({
  rfCode,
  title,
  compact = false,
  className,
}: {
  rfCode: string;
  title: string;
  compact?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-test="rf-code-qr"
        aria-label={t('rfCode.showQrAria')}
        title={t('rfCode.showQrAria')}
        className={clsx(
          'shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 hover:bg-zinc-50 dark:hover:bg-zinc-800 font-bold transition-colors cursor-pointer',
          compact ? 'size-11 sm:size-8' : 'min-h-11 py-2.5 px-3 text-xs',
          className
        )}
      >
        <QrCode className="w-4 h-4" aria-hidden="true" />
        {!compact && <span>{t('rfCode.showQr')}</span>}
      </button>
      {open && <RfQrSheet rfCode={rfCode} title={title} onClose={() => setOpen(false)} />}
    </>
  );
}

/** The formatted reference with its copy and QR actions (payment detail, edit modal). */
export function RfCodeActions({
  rfCode,
  title,
  align = 'end',
  className,
}: {
  rfCode: string;
  title: string;
  /** `start` puts the code and its buttons on the left, for a full-width stacked row. */
  align?: 'start' | 'end';
  className?: string;
}) {
  return (
    <div
      className={clsx(
        'flex flex-col gap-1.5 min-w-0',
        align === 'start' ? 'items-start text-left' : 'items-end text-right',
        className
      )}
      data-test="rf-code-actions"
    >
      <FormattedRfCode rfCode={rfCode} className="text-sm leading-relaxed text-zinc-900 dark:text-zinc-100" />
      <div className="flex items-center gap-1.5">
        <RfCodeCopyButton rfCode={rfCode} />
        <RfQrButton rfCode={rfCode} title={title} />
      </div>
    </div>
  );
}
