'use client';

import React, { useId, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { AlertCircle, CheckCircle2, Loader2, ScanLine } from 'lucide-react';
import { useTranslation } from '@/context/LanguageContext';
import { interpolate } from '@/lib/i18n/translator';
import { extractRfCode, normalizeRfCode, RF_CODE_LENGTH, rfCodeInputState } from '@/lib/rf-code';
import { scanRfCode, useIsNativeShell } from '@/lib/native-bridge';
import { FormattedRfCode, RfCodeCopyButton, RfQrButton } from './rf-code-actions';

const FIELD =
  'w-full min-h-11 px-3 py-2 rounded-xl border bg-zinc-50 dark:bg-zinc-950/50 text-xs min-[380px]:text-sm font-mono tracking-normal sm:tracking-wide text-zinc-900 dark:text-white focus:outline-hidden focus:ring-2';
const LABEL = 'block text-xs font-semibold text-zinc-700 dark:text-zinc-300';

interface RfCodeFieldProps {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  /** A pasted DIAS payload or OCR text may also state the amount; the form can pre-fill its own field. */
  onExtractAmount?: (amount: number) => void;
  id?: string;
  className?: string;
}

/*
 * The one RF-code input (Κωδικός RF): uppercase, 25 characters, live ISO 11649 feedback.
 * Pasting a whole DIAS QR payload or copied bill text pulls the code (and amount, when offered)
 * out of it instead of filling the field with noise.
 */
/* Locale-aware euro amount so the detected figure matches the field's own decimal style. */
function formatDetectedAmount(amount: number, language: string): string {
  return new Intl.NumberFormat(language === 'el' ? 'el-GR' : 'en-US', { style: 'currency', currency: 'EUR' }).format(amount);
}

export function RfCodeField({ value, onChange, disabled = false, onExtractAmount, id, className }: RfCodeFieldProps) {
  const { t, language } = useTranslation();
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const statusId = `${inputId}-status`;
  const state = rfCodeInputState(value);
  const [pastedAmount, setPastedAmount] = useState<number | null>(null);
  const isNative = useIsNativeShell();
  const [scanError, setScanError] = useState<'denied' | 'permanent' | null>(null);
  const [scanning, setScanning] = useState(false);
  const showScan = isNative && !disabled;
  const feedbackRef = useRef<HTMLDivElement>(null);

  const handlePaste = (event: React.ClipboardEvent<HTMLInputElement>) => {
    const text = event.clipboardData.getData('text');
    if (!text) return;
    const found = extractRfCode(text);
    // A bare code is handled by the normal change event; only a longer payload needs extracting.
    if (!found || normalizeRfCode(text).length === RF_CODE_LENGTH) return;
    event.preventDefault();
    setScanError(null);
    onChange(found.rfCode);
    if (found.amount !== null) {
      setPastedAmount(found.amount);
      onExtractAmount?.(found.amount);
    }
  };

  /* The native scanner returns the same shape as a paste, so an amount can pre-fill the form. */
  const handleScan = async () => {
    if (scanning) return;
    setScanError(null);
    setScanning(true);
    try {
      const result = await scanRfCode({
        title: t('rfScan.title'),
        hint: t('rfScan.hint'),
        cancelLabel: t('rfScan.cancel'),
        torchLabel: t('rfScan.torch'),
      });
      if (result.status === 'scanned' && result.rfCode) {
        setPastedAmount(null);
        onChange(normalizeRfCode(result.rfCode));
        if (typeof result.amount === 'number' && Number.isFinite(result.amount) && result.amount > 0) {
          setPastedAmount(result.amount);
          onExtractAmount?.(result.amount);
        }
      } else if (result.status === 'permission_denied') {
        setScanError(result.permanentlyDenied ? 'permanent' : 'denied');
      }
      if (result.status === 'scanned' || result.status === 'permission_denied') {
        requestAnimationFrame(() =>
          feedbackRef.current?.scrollIntoView({
            block: 'nearest',
            behavior: 'smooth',
          }),
        );
      }
    } finally {
      setScanning(false);
    }
  };

  const status = {
    empty: {
      className: 'text-zinc-500 dark:text-zinc-400',
      text: t('rfCode.hint'),
    },
    incomplete: {
      className: 'text-zinc-500 dark:text-zinc-400',
      text: interpolate(t('rfCode.incomplete'), {
        count: state.value.length,
        total: RF_CODE_LENGTH,
      }),
    },
    valid: {
      className: 'text-emerald-600 dark:text-emerald-400',
      text: t('rfCode.valid'),
    },
    invalid: {
      className: 'text-rose-600 dark:text-rose-400',
      text: t('rfCode.invalid'),
    },
  }[state.status];

  return (
    <div className={clsx('space-y-1.5', className)} data-test="rf-code-field">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={inputId} className={LABEL}>
          {t('rfCode.label')}
        </label>
        {showScan && (
          <button
            type="button"
            data-test="rf-scan-btn"
            onClick={() => void handleScan()}
            disabled={scanning}
            className="shrink-0 inline-flex items-center justify-center gap-1.5 min-h-11 px-3 py-2 rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-xs font-bold transition-colors cursor-pointer hover:bg-indigo-100 dark:hover:bg-indigo-950/70 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {scanning ? (
              <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            ) : (
              <ScanLine className="size-4" aria-hidden="true" />
            )}
            <span>{t('rfScan.button')}</span>
          </button>
        )}
      </div>
      <input
        id={inputId}
        data-test="rf-code-input"
        type="text"
        inputMode="text"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        maxLength={RF_CODE_LENGTH}
        value={state.value}
        disabled={disabled}
        placeholder={t('rfCode.placeholder')}
        onChange={(event) => {
          setPastedAmount(null);
          setScanError(null);
          onChange(normalizeRfCode(event.target.value).slice(0, RF_CODE_LENGTH));
        }}
        onPaste={handlePaste}
        aria-invalid={state.status === 'invalid'}
        aria-describedby={statusId}
        className={clsx(
          FIELD,
          state.status === 'valid'
            ? 'border-emerald-300 dark:border-emerald-800/70 focus:ring-emerald-500'
            : state.status === 'invalid'
              ? 'border-rose-300 dark:border-rose-900/70 focus:ring-rose-500'
              : 'border-zinc-200 dark:border-zinc-800 focus:ring-indigo-500',
          disabled && 'opacity-60 cursor-not-allowed',
        )}
      />

      <div ref={feedbackRef} className="space-y-1.5">
        <p
          id={statusId}
          role="status"
          aria-live="polite"
          data-test="rf-code-status"
          className={clsx('flex items-center gap-1.5 text-xs font-medium', status.className)}
        >
          {state.status === 'valid' && <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />}
          {state.status === 'invalid' && <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />}
          <span className="break-words">
            {status.text}
            {pastedAmount !== null && ` · ${interpolate(t('rfCode.amountFound'), { amount: formatDetectedAmount(pastedAmount, language) })}`}
          </span>
        </p>

        {scanError && (
          <p
            role="alert"
            data-test="rf-scan-error"
            className="flex items-start gap-2 rounded-xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200 [overflow-wrap:anywhere]"
          >
            <AlertCircle className="size-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              {scanError === 'permanent' ? t('rfScan.permissionDeniedPermanent') : t('rfScan.permissionDenied')}
            </span>
          </p>
        )}

        {state.status === 'valid' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 px-3 py-2">
            <FormattedRfCode
              rfCode={state.value}
              data-test="rf-code-formatted"
              className="text-xs sm:text-sm text-emerald-900 dark:text-emerald-200 leading-relaxed"
            />
            <div className="flex items-center gap-1.5">
              <RfCodeCopyButton rfCode={state.value} />
              <RfQrButton rfCode={state.value} title={t('rfCode.qrTitle')} />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
