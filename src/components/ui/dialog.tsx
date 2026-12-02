'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { clsx } from 'clsx';
import { X } from 'lucide-react';
import { useTranslation } from '@/context/LanguageContext';
import { lockScroll, unlockScroll } from '@/lib/scroll-lock';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Open dialogs, innermost last. */
interface OpenDialogEntry {
  token: symbol;
  close: () => void;
  dismissible: boolean;
}

const openDialogs: OpenDialogEntry[] = [];

/* Open/closed listeners: let overlays such as the toast move away from bottom sheets. The
   notification is deferred so subscribers can set React state outside the effect turn. */
const dialogOpenListeners = new Set<(hasOpen: boolean) => void>();
let lastHasOpen = false;

function notifyDialogOpen() {
  const hasOpen = openDialogs.length > 0;
  if (hasOpen === lastHasOpen) return;
  lastHasOpen = hasOpen;
  queueMicrotask(() => dialogOpenListeners.forEach((cb) => cb(openDialogs.length > 0)));
}

export function subscribeDialogOpen(cb: (hasOpen: boolean) => void): () => void {
  dialogOpenListeners.add(cb);
  queueMicrotask(() => cb(openDialogs.length > 0));
  return () => {
    dialogOpenListeners.delete(cb);
  };
}

/**
 * Close the topmost dismissible dialog (used by the Android hardware Back button).
 * Returns `true` when a dialog was closed, `false` when there is nothing left to close.
 */
export function closeTopmostDialog(): boolean {
  const entry = openDialogs[openDialogs.length - 1];
  if (!entry || !entry.dismissible) return false;
  entry.close();
  return true;
}

const SIZES = { sm: 'sm:max-w-sm', md: 'sm:max-w-md', lg: 'sm:max-w-lg' } as const;

interface DialogProps {
  onClose: () => void;
  title: React.ReactNode;
  description?: React.ReactNode;
  /** Icon tile left of the title. */
  icon?: React.ReactNode;
  /** Pinned action bar (Cancel / Submit). Children stretch on mobile. */
  footer?: React.ReactNode;
  children: React.ReactNode;
  size?: keyof typeof SIZES;
  /** False while submitting: blocks Escape, backdrop and the close button. */
  dismissible?: boolean;
  /** 'right' = full-height side drawer from sm (day agenda); always a bottom sheet below sm. */
  placement?: 'center' | 'right';
  /** Stacked dialogs (opened from inside another dialog) sit one layer higher. */
  stacked?: boolean;
  /** When set, the panel is a <form> so footer submit buttons submit it. */
  onSubmit?: (e: React.FormEvent) => void;
  /**
   * Phone sheet that must stay usable with the on-screen keyboard: the overlay follows the visual
   * viewport (the keyboard shrinks it) and the sheet may use all of it, so the footer stays visible.
   */
  fitVisualViewport?: boolean;
  className?: string;
}

/*
 * The one modal shell. Below sm it is a bottom sheet (full width, rounded top,
 * max 90dvh, scrolling body, footer pinned above the home indicator); from sm it
 * is a centred dialog or a right-hand drawer. It owns Escape, backdrop click,
 * page scroll lock and returning focus to the opener.
 */
export function Dialog({
  onClose,
  title,
  description,
  icon,
  footer,
  children,
  size = 'md',
  dismissible = true,
  placement = 'center',
  stacked = false,
  onSubmit,
  fitVisualViewport = false,
  className,
}: DialogProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLElement>(null);

  // Captured during the first render, before children with autoFocus take focus.
  const [opener] = useState(() =>
    typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)
  );

  // Latest values without re-running the mount effect on every render.
  const closeRef = useRef(onClose);
  const dismissibleRef = useRef(dismissible);
  const entryRef = useRef<OpenDialogEntry | null>(null);
  useEffect(() => {
    closeRef.current = onClose;
    dismissibleRef.current = dismissible;
    if (entryRef.current) entryRef.current.dismissible = dismissible;
  });

  /*
   * Mount-only: register on the open-dialog stack (only the top one reacts to
   * Escape/Tab, so a stacked dialog never closes its parent), trap Tab inside
   * the panel, lock page scroll, and hand focus back to the opener on close.
   */
  useEffect(() => {
    const token = Symbol('dialog');
    const entry: OpenDialogEntry = {
      token,
      close: () => closeRef.current(),
      dismissible: dismissibleRef.current,
    };
    entryRef.current = entry;
    openDialogs.push(entry);
    notifyDialogOpen();
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });

    const onKeyDown = (e: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1]?.token !== token || !panel) return;
      if (e.key === 'Escape') {
        if (dismissibleRef.current) closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const focusable = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.offsetParent !== null
      );
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || !panel.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !panel.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    lockScroll(document.body.style);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      const index = openDialogs.indexOf(entry);
      if (index >= 0) openDialogs.splice(index, 1);
      notifyDialogOpen();
      entryRef.current = null;
      unlockScroll(document.body.style);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount/unmount only; latest props are read via refs
  }, []);

  const [viewport, setViewport] = useState<{ top: number; height: number } | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!fitVisualViewport || !vv) return;
    const sync = () => setViewport({ top: vv.offsetTop, height: vv.height });
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
    };
  }, [fitVisualViewport]);

  const isRight = placement === 'right';
  const Panel = onSubmit ? 'form' : 'div';

  const overlay = (
    <div
      className={clsx(
        'fixed inset-0 w-full flex items-end bg-zinc-950/60 backdrop-blur-xs',
        stacked ? 'z-[60]' : 'z-50',
        isRight ? 'sm:items-stretch sm:justify-end' : 'sm:items-center sm:justify-center sm:p-4'
      )}
      style={viewport ? { top: viewport.top, height: viewport.height, bottom: 'auto' } : undefined}
    >
      <div className="absolute inset-0" aria-hidden="true" onClick={() => dismissible && onClose()} />
      <Panel
        ref={panelRef as React.Ref<HTMLFormElement & HTMLDivElement>}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        onSubmit={onSubmit}
        className={clsx(
          'dialog-panel relative flex flex-col w-full min-w-0 max-w-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-2xl rounded-t-3xl outline-none',
          fitVisualViewport ? 'max-h-[calc(100%-0.5rem)] sm:max-h-[90dvh]' : 'max-h-[90dvh]',
          isRight
            ? 'sm:max-w-md sm:max-h-none sm:h-full sm:rounded-none sm:border-y-0 sm:border-r-0'
            : clsx('sm:rounded-3xl', SIZES[size]),
          className
        )}
      >
        <div className="sm:hidden mx-auto mt-2.5 h-1 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700" aria-hidden="true" />

        <header className="shrink-0 flex items-start justify-between gap-3 px-5 sm:px-6 pt-3 sm:pt-6 pb-4 border-b border-zinc-100 dark:border-zinc-800">
          <div className="flex items-start gap-3 min-w-0">
            {icon && <div className="shrink-0">{icon}</div>}
            <div className="min-w-0">
              <h2 id={titleId} className="text-base font-bold text-zinc-900 dark:text-white break-words">
                {title}
              </h2>
              {description && (
                <p id={descriptionId} className="text-xs text-zinc-500 mt-0.5">
                  {description}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={!dismissible}
            aria-label={t('common.close')}
            className="-mr-2 -mt-1 size-11 sm:size-9 shrink-0 rounded-xl inline-flex items-center justify-center text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer disabled:opacity-50"
          >
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-4">{children}</div>

        {footer && (
          <footer className="shrink-0 flex flex-wrap items-center justify-end gap-2 px-5 sm:px-6 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] sm:pb-6 border-t border-zinc-100 dark:border-zinc-800 [&>*]:flex-1 [&>*]:min-w-0 [&>*]:whitespace-normal sm:[&>*]:flex-none max-sm:[&>*]:min-h-11">
            {footer}
          </footer>
        )}
      </Panel>
    </div>
  );

  /*
   * Portal to document.body: a dialog opened from inside a `container-type` element, an
   * `overflow-hidden` card or a local `z-index` stack (PaymentRow, DueSoonCard and friends) would
   * otherwise be trapped in that stacking context and paint under the z-40 bottom bar or the
   * z-30 sidebar/top bar, no matter its own z-50.
   */
  return typeof document === 'undefined' ? overlay : createPortal(overlay, document.body);
}
