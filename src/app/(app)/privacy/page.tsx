'use client';

import React from 'react';
import Link from 'next/link';
import {
  BellOff,
  Camera,
  Database,
  Mail,
  ScrollText,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { useTranslation } from '@/context/LanguageContext';

/**
 * Public Privacy Policy (ticket #19). Renders without an account, in the reader's language, and
 * covers the three things Play Store requires in writing: account data, the optional on-device
 * camera scan, and notification processing that never leaves the phone.
 */
export default function PrivacyPage() {
  const { t } = useTranslation();

  const sections = [
    { key: 'accountData', icon: Database, tone: 'indigo' },
    { key: 'camera', icon: Camera, tone: 'sky' },
    { key: 'notifications', icon: BellOff, tone: 'emerald' },
    { key: 'sharedBudgets', icon: Users, tone: 'amber' },
    { key: 'retention', icon: Trash2, tone: 'rose' },
    { key: 'rights', icon: ScrollText, tone: 'violet' },
    { key: 'contact', icon: Mail, tone: 'zinc' },
  ] as const;

  const toneClasses: Record<(typeof sections)[number]['tone'], string> = {
    indigo: 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border-indigo-200/80 dark:border-indigo-900/60',
    sky: 'bg-sky-50 dark:bg-sky-950/50 text-sky-600 dark:text-sky-400 border-sky-200/80 dark:border-sky-900/60',
    emerald:
      'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 border-emerald-200/80 dark:border-emerald-900/60',
    amber: 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400 border-amber-200/80 dark:border-amber-900/60',
    rose: 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 border-rose-200/80 dark:border-rose-900/60',
    violet:
      'bg-violet-50 dark:bg-violet-950/50 text-violet-600 dark:text-violet-400 border-violet-200/80 dark:border-violet-900/60',
    zinc: 'bg-zinc-100 dark:bg-zinc-800/60 text-zinc-600 dark:text-zinc-300 border-zinc-200/80 dark:border-zinc-700/60',
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6 py-6 px-4 sm:px-6" data-test="privacy-page">
      <header className="space-y-3">
        <div className="flex items-start gap-3">
          <div className="size-11 sm:size-12 shrink-0 rounded-2xl bg-gradient-to-tr from-indigo-600 to-sky-400 flex items-center justify-center text-white shadow-md shadow-indigo-500/20">
            <ShieldCheck className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-zinc-900 dark:text-white break-words">
              {t('privacy.title')}
            </h1>
            <p className="text-sm text-zinc-500 dark:text-zinc-400 mt-1 leading-relaxed">
              {t('privacy.subtitle')}
            </p>
          </div>
        </div>
        <p className="text-meta font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
          {t('privacy.updated')}
        </p>
      </header>

      <p className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800/80 rounded-3xl p-5 sm:p-6 text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed shadow-sm">
        {t('privacy.intro')}
      </p>

      <div className="space-y-4">
        {sections.map(({ key, icon: Icon, tone }) => (
          <section
            key={key}
            aria-labelledby={`privacy-${key}`}
            className="bg-white dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800/80 rounded-3xl p-5 sm:p-6 shadow-sm"
          >
            <h2
              id={`privacy-${key}`}
              className="text-base font-bold text-zinc-900 dark:text-white flex items-start gap-2.5"
            >
              <span
                className={`size-8 shrink-0 rounded-xl border flex items-center justify-center ${toneClasses[tone]}`}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 break-words pt-1">{t(`privacy.${key}Title`)}</span>
            </h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed mt-3 break-words">
              {t(`privacy.${key}Body`)}
            </p>
          </section>
        ))}
      </div>

      <div className="flex flex-col sm:flex-row gap-3 pt-2 pb-4">
        <Link
          href="/"
          className="inline-flex items-center justify-center min-h-11 px-5 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm shadow-md shadow-indigo-600/20 transition-colors"
        >
          {t('legal.backToApp')}
        </Link>
        <Link
          href="/delete-account"
          className="inline-flex items-center justify-center min-h-11 px-5 py-3 rounded-xl border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300 font-bold text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800/60 transition-colors"
        >
          {t('privacy.deleteAccountCta')}
        </Link>
      </div>
    </div>
  );
}
