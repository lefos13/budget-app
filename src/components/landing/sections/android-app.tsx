'use client';

import React from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  BellRing,
  Check,
  CloudOff,
  Fingerprint,
  Landmark,
  ScanLine,
  ShieldCheck,
  Smartphone,
  X,
  Zap,
} from 'lucide-react';
import { useTranslation } from '@/context/LanguageContext';
import { useRememberPageLanguage } from '@/components/landing/language-links';
import { PhoneFrame } from '@/components/landing/mockups/phone-frame';
import { mockWallet as w } from '@/components/landing/mockups/fixture';
import { formatCurrency } from '@/lib/formatters';

const DETECTED_AMOUNT = 23.4;

export function AndroidApp() {
  const { t } = useTranslation();
  const a = t.landing.androidApp;
  const rememberLanguage = useRememberPageLanguage();

  /* `fullOnly` marks a capability that ships only in the sideloaded `full` flavor, not the Play build. */
  const capabilities = [
    { id: 'scan', Icon: ScanLine, title: a.scanTitle, body: a.scanBody },
    { id: 'bank', Icon: Landmark, title: a.bankTitle, body: a.bankBody },
    { id: 'detect', Icon: BellRing, title: a.detectTitle, body: a.detectBody, fullOnly: true },
    { id: 'offline', Icon: CloudOff, title: a.offlineTitle, body: a.offlineBody },
    { id: 'biometric', Icon: Fingerprint, title: a.biometricTitle, body: a.biometricBody },
  ];

  return (
    <section id="android-app" aria-labelledby="android-app-title" className="py-14 sm:py-20">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid lg:grid-cols-12 gap-10 lg:gap-16 items-center">
        <div className="min-w-0 lg:col-span-7">
          <div className="flex flex-wrap items-center gap-2">
            <p className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
              <Smartphone className="h-4 w-4" aria-hidden="true" />
              {a.eyebrow}
            </p>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
              <span className="relative flex h-1.5 w-1.5" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-500 opacity-60 motion-safe:animate-ping" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
              </span>
              {a.statusPill}
            </span>
          </div>
          <p className="mt-4 text-sm font-bold text-zinc-500 dark:text-zinc-400">{a.status}</p>
          <h2
            id="android-app-title"
            className="mt-1 text-3xl sm:text-4xl font-black tracking-tight text-zinc-900 dark:text-white text-balance"
          >
            {a.title}
          </h2>
          <p className="mt-4 text-base sm:text-lg text-zinc-600 dark:text-zinc-400 leading-relaxed text-pretty">
            {a.intro}
          </p>

          <ul aria-label={a.capabilitiesLabel} className="mt-8 grid gap-3 sm:grid-cols-2">
            {capabilities.map(({ id, Icon, title, body, fullOnly }, i) => (
              <li
                key={id}
                className={`min-w-0 rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 shadow-sm ${
                  i === capabilities.length - 1 ? 'sm:col-span-2' : ''
                }`}
              >
                <div className="flex items-start gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                    <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-base font-black text-zinc-900 dark:text-white text-balance">{title}</h3>
                    <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed text-pretty">{body}</p>
                    {fullOnly && (
                      <p className="mt-2 inline-flex rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-bold text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                        {a.detectNote}
                      </p>
                    )}
                  </div>
                </div>
              </li>
            ))}
          </ul>

          <div className="mt-8 flex flex-col sm:flex-row sm:items-center gap-4">
            <Link
              href="/register"
              onClick={rememberLanguage}
              className="inline-flex items-center justify-center gap-2 px-6 py-3.5 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm text-center shadow-lg shadow-indigo-600/20 transition-all hover:scale-[1.02] active:scale-[0.98]"
            >
              {a.cta}
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </Link>
            <Link
              href="/privacy"
              onClick={rememberLanguage}
              className="inline-flex items-center gap-1.5 text-sm font-bold text-zinc-600 hover:text-indigo-600 dark:text-zinc-400 dark:hover:text-indigo-300 transition-colors"
            >
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              {a.privacyLink}
            </Link>
          </div>
        </div>

        <div className="min-w-0 lg:col-span-5">
          <AndroidAppMockup />
        </div>
      </div>
    </section>
  );
}

/* A static phone screen: everything is aria-hidden and described once by the role="img" label. */
function AndroidAppMockup() {
  const { t } = useTranslation();
  const m = t.landing.androidApp.mock;
  const money = (n: number) => formatCurrency(n, w.currency);
  const electricity = w.bills.find((b) => b.labelKey === 'billElectricity') ?? w.bills[0];

  return (
    <div role="img" aria-label={m.ariaLabel} className="relative">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-10 bottom-10 -z-10 mx-auto max-w-[320px] rounded-[3rem] bg-gradient-to-br from-emerald-400/15 via-indigo-500/15 to-sky-400/15 blur-2xl"
      />
      <PhoneFrame className="max-w-[300px] sm:max-w-[320px] mx-auto">
        <div aria-hidden="true" className="flex h-full flex-col gap-3.5 overflow-hidden bg-white px-3.5 pb-4 dark:bg-zinc-950">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-black text-zinc-900 dark:text-white">{t.landing.brandName}</span>
            <div className="flex flex-wrap items-center gap-1">
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 px-1.5 py-0.5 text-[9px] font-bold text-sky-700 dark:bg-sky-500/15 dark:text-sky-300">
                <CloudOff className="h-2.5 w-2.5 shrink-0" />
                {m.offlineReady}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-1.5 py-0.5 text-[9px] font-bold text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                <Fingerprint className="h-2.5 w-2.5 shrink-0" />
                {m.biometricLock}
              </span>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-br from-indigo-600 to-sky-500 p-3.5 text-white shadow-md shadow-indigo-600/20">
            <p className="text-[10px] font-bold uppercase tracking-widest text-white/80">{m.leftThisMonth}</p>
            <p className="mt-0.5 text-2xl font-black tabular-nums">{money(w.monthlyBudget - w.spent)}</p>
          </div>

          <div className="rounded-2xl border border-zinc-200/80 bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
                <Zap className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-black text-zinc-900 dark:text-white">{m.billTitle}</p>
                <p className="truncate text-[10px] font-semibold text-amber-600 dark:text-amber-400">{m.billDue}</p>
              </div>
              <span className="shrink-0 text-sm font-black tabular-nums text-zinc-900 dark:text-white">
                {money(electricity.amount)}
              </span>
            </div>
            <div className="mt-2.5 rounded-lg bg-zinc-100 px-2 py-1.5 dark:bg-zinc-800">
              <p className="text-[9px] font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">{m.rfLabel}</p>
              <p className="truncate font-mono text-[11px] font-bold tracking-wide text-zinc-800 dark:text-zinc-100">{m.rfCode}</p>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              <span className="inline-flex min-w-0 items-center justify-center gap-1 rounded-lg border border-zinc-200 px-1.5 py-1.5 text-[10px] font-bold text-zinc-700 dark:border-zinc-700 dark:text-zinc-200">
                <ScanLine className="h-3 w-3 shrink-0" />
                <span className="truncate">{m.scanRf}</span>
              </span>
              <span className="inline-flex min-w-0 items-center justify-center gap-1 rounded-lg bg-indigo-600 px-1.5 py-1.5 text-[10px] font-bold text-white">
                <Landmark className="h-3 w-3 shrink-0" />
                <span className="truncate">{m.openBank}</span>
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-indigo-200 bg-white p-3 shadow-md shadow-indigo-500/10 ring-2 ring-indigo-500/15 dark:border-indigo-500/40 dark:bg-zinc-900 dark:ring-indigo-400/15">
            <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-300">
              <BellRing className="h-3 w-3" />
              {m.pendingTitle}
            </p>
            <div className="mt-2 flex items-center gap-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-black text-zinc-900 dark:text-white">{m.merchant}</p>
                <p className="truncate text-[10px] font-semibold text-zinc-500 dark:text-zinc-400">{m.cardPayment}</p>
              </div>
              <span className="shrink-0 text-sm font-black tabular-nums text-zinc-900 dark:text-white">
                {money(DETECTED_AMOUNT)}
              </span>
            </div>
            <div className="mt-2.5 grid grid-cols-2 gap-1.5">
              <span className="inline-flex min-w-0 items-center justify-center gap-1 rounded-lg border border-zinc-200 px-1.5 py-1.5 text-[10px] font-bold text-zinc-600 dark:border-zinc-700 dark:text-zinc-300">
                <X className="h-3 w-3 shrink-0" />
                <span className="truncate">{m.dismiss}</span>
              </span>
              <span className="inline-flex min-w-0 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-1.5 py-1.5 text-[10px] font-bold text-white">
                <Check className="h-3 w-3 shrink-0" strokeWidth={3} />
                <span className="truncate">{m.approve}</span>
              </span>
            </div>
            <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[9px] font-bold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-300">
              <ShieldCheck className="h-2.5 w-2.5" />
              {m.onDevice}
            </p>
          </div>

          <p className="mt-auto flex items-center gap-1.5 rounded-xl border border-zinc-200/90 bg-zinc-50/70 px-2.5 py-2 text-[10px] font-semibold leading-snug text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900/60 dark:text-zinc-300">
            <Landmark className="h-3 w-3 shrink-0 text-indigo-600 dark:text-indigo-300" />
            {m.returnPrompt}
          </p>
        </div>
      </PhoneFrame>
    </div>
  );
}
