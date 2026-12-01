'use client';

import React, { useMemo, useState } from 'react';
import { clsx } from 'clsx';
import { useTranslation } from '@/context/LanguageContext';
import { formatCurrency } from '@/lib/formatters';
import { formatCalendarDate, type CalendarDate } from '@/lib/calendar-date';
import { interpolate } from '@/lib/i18n/translator';
import type { MonthKey } from '@/lib/month';
import { buildPaymentsCalendar } from '@/lib/payments-calendar';
import type { UpcomingPayment, UpcomingPaymentsModel } from '@/lib/upcoming-payments';
import { PaymentRow } from './payment-row';

interface PaymentsCalendarProps {
  model: UpcomingPaymentsModel;
  monthKey: MonthKey;
  currency: string;
  canSettle: boolean;
  settlingKey: string | null;
  onSettle: (payment: UpcomingPayment) => void;
  onOpen: (payment: UpcomingPayment) => void;
}

const MAX_CELL_ITEMS = 3;

/*
 * The calendar view of Payments. One month grid, two densities:
 * - phone: each day is a ≥44px button with up to three markers (rose when overdue);
 * - desktop (md+): each day lists its payments (title + full amount) and a "+N" overflow.
 * Tapping a day shows that day's payments under the grid as regular payment rows (Εξόφληση,
 * detail sheet), so settling works the same as in the list.
 */
export function PaymentsCalendar({ model, monthKey, currency, canSettle, settlingKey, onSettle, onOpen }: PaymentsCalendarProps) {
  const { t, dateLocale } = useTranslation();
  const calendar = useMemo(() => buildPaymentsCalendar(model, monthKey), [model, monthKey]);
  const [pickedDay, setPickedDay] = useState<{ month: MonthKey; date: CalendarDate } | null>(null);
  const selectedDay = pickedDay?.month === monthKey ? pickedDay.date : calendar.defaultDay;
  const days = calendar.weeks.flat();
  const selected = days.find((d) => d.date === selectedDay && d.inMonth) ?? null;

  const countLabel = (count: number) =>
    count === 1 ? t('payments.calendarCountOne') : interpolate(t('payments.calendarCountMany'), { count });

  return (
    <div className="space-y-4" data-test="payments-calendar">
      <div className="-mx-4 sm:mx-0 border-y sm:border sm:rounded-3xl border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-xs overflow-hidden">
        <div className="grid grid-cols-7 border-b border-zinc-100 dark:border-zinc-800" aria-hidden="true">
          {calendar.weeks[0].map((day) => (
            <div
              key={day.date}
              className="py-2 text-center text-meta font-bold uppercase tracking-wide text-zinc-500 dark:text-zinc-400"
            >
              <span className="md:hidden">{formatCalendarDate(day.date, 'EEEEEE', dateLocale)}</span>
              <span className="hidden md:inline">{formatCalendarDate(day.date, 'EEE', dateLocale)}</span>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7" role="group" aria-label={t('payments.calendarLabel')}>
          {days.map((day) => {
            const isSelected = day.date === selected?.date;
            const label = `${formatCalendarDate(day.date, 'EEEE d MMMM', dateLocale)}${
              day.payments.length ? `, ${countLabel(day.payments.length)}` : ''
            }`;
            if (!day.inMonth) {
              return (
                <div
                  key={day.date}
                  aria-hidden="true"
                  className="min-h-12 md:min-h-24 border-b border-r border-zinc-100 dark:border-zinc-800/70 bg-zinc-50/60 dark:bg-zinc-950/30 [&:nth-child(7n)]:border-r-0"
                />
              );
            }
            return (
              <div
                key={day.date}
                data-test="calendar-day"
                data-date={day.date}
                data-count={day.payments.length}
                className={clsx(
                  'relative min-h-12 md:min-h-24 border-b border-r border-zinc-100 dark:border-zinc-800/70 [&:nth-child(7n)]:border-r-0',
                  isSelected && 'bg-indigo-50/70 dark:bg-indigo-950/30'
                )}
              >
                {/* The whole cell is the day button; desktop payment chips sit above it. */}
                <button
                  type="button"
                  onClick={() => setPickedDay({ month: monthKey, date: day.date })}
                  aria-pressed={isSelected}
                  aria-label={label}
                  className="absolute inset-0 w-full cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-indigo-500 hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40 transition-colors"
                />
                <div className="relative pointer-events-none flex flex-col items-center md:items-stretch gap-1 p-1 md:p-1.5">
                  <div className="flex items-center justify-center md:justify-between gap-1">
                    <span
                      className={clsx(
                        'size-[28px] inline-flex items-center justify-center rounded-full text-sm tabular-nums',
                        day.isToday
                          ? 'bg-indigo-600 text-white font-bold'
                          : isSelected
                            ? 'text-indigo-700 dark:text-indigo-300 font-bold'
                            : 'text-zinc-700 dark:text-zinc-300 font-semibold'
                      )}
                    >
                      {Number(day.date.slice(8, 10))}
                    </span>
                    {day.payments.length > 0 && (
                      <span className="hidden md:inline text-meta font-bold tabular-nums text-zinc-500 dark:text-zinc-400 whitespace-nowrap">
                        {formatCurrency(day.total, currency)}
                      </span>
                    )}
                  </div>

                  {day.payments.length > 0 && (
                    <span className="md:hidden flex items-center gap-0.5" data-test="calendar-day-marker">
                      {day.payments.slice(0, MAX_CELL_ITEMS).map((p) => (
                        <span
                          key={p.key}
                          className={clsx('size-1.5 rounded-full', p.overdue ? 'bg-rose-500' : 'bg-indigo-500')}
                        />
                      ))}
                    </span>
                  )}

                  <ul className="hidden md:flex flex-col gap-0.5">
                    {day.payments.slice(0, MAX_CELL_ITEMS).map((p) => (
                      <li key={p.key}>
                        <button
                          type="button"
                          onClick={() => onOpen(p)}
                          data-test="calendar-item"
                          className={clsx(
                            'pointer-events-auto w-full flex items-center gap-1 px-1.5 py-0.5 rounded-md text-meta font-semibold text-left cursor-pointer transition-colors',
                            p.overdue
                              ? 'bg-rose-50 text-rose-700 hover:bg-rose-100 dark:bg-rose-950/50 dark:text-rose-300'
                              : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700'
                          )}
                        >
                          <span className="min-w-0 flex-1 truncate">{p.title}</span>
                        </button>
                      </li>
                    ))}
                    {day.payments.length > MAX_CELL_ITEMS && (
                      <li className="px-1.5 text-meta font-semibold text-zinc-500 dark:text-zinc-400">
                        {interpolate(t('payments.calendarMore'), { count: day.payments.length - MAX_CELL_ITEMS })}
                      </li>
                    )}
                  </ul>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {selected && (
        <section aria-live="polite" className="space-y-2" data-test="calendar-day-list" data-date={selected.date}>
          <div className="flex flex-wrap items-baseline justify-between gap-3 px-1">
            <h2 className="text-base font-bold text-zinc-900 dark:text-white first-letter:uppercase">
              {formatCalendarDate(selected.date, 'EEEE d MMMM', dateLocale)}
            </h2>
            {selected.payments.length > 0 && (
              <span className="text-sm font-semibold text-zinc-600 dark:text-zinc-300 tabular-nums break-words">
                {formatCurrency(selected.total, currency)}
              </span>
            )}
          </div>
          {selected.payments.length === 0 ? (
            <p className="px-4 py-6 rounded-3xl border border-dashed border-zinc-200 dark:border-zinc-800 text-center text-sm text-zinc-600 dark:text-zinc-300">
              {t('payments.calendarDayEmpty')}
            </p>
          ) : (
            <ul className="rounded-3xl border border-zinc-200/90 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 shadow-xs divide-y divide-zinc-100 dark:divide-zinc-800 overflow-hidden">
              {selected.payments.map((payment) => (
                <li key={payment.key} data-test="payment-row" data-payment-key={payment.key}>
                  <PaymentRow
                    payment={payment}
                    today={model.today}
                    currency={currency}
                    canSettle={canSettle}
                    settling={settlingKey === payment.key}
                    onSettle={() => onSettle(payment)}
                    onOpen={() => onOpen(payment)}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
