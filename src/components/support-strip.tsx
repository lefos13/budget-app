'use client';

import React from 'react';
import { useTranslation } from '@/context/LanguageContext';
import { useIsNativeShell } from '@/lib/native-bridge';
import { SupportLinkButtons } from '@/components/support/support-link-buttons';

export function SupportStrip() {
  const { t } = useTranslation();
  const isNative = useIsNativeShell();

  // Google Play Payments Policy: no external donation links inside the native shell.
  if (isNative) return null;

  return (
    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-4 py-3 rounded-2xl border border-dashed border-zinc-200 dark:border-zinc-800">
      <p className="text-xs text-zinc-500 dark:text-zinc-400">
        {t('support.stripText')}
      </p>
      {/* 44px touch targets on mobile */}
      <SupportLinkButtons variant="subtle" className="[&>a]:min-h-11 sm:[&>a]:min-h-0" />
    </div>
  );
}
