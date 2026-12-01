'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useApp } from '@/context/AppContext';
import { closeTopmostDialog } from '@/components/ui/dialog';
import { normalizePathname } from '@/lib/navigation';
import {
  configureNativeStatusBar,
  exitOrMinimizeApp,
  hideNativeSplash,
  isNativeShell,
  mapDeepLinkToAppPath,
  registerAppUrlOpenHandler,
  registerBackButtonHandler,
} from '@/lib/native-bridge';

/**
 * Native-only glue mounted under `AppProvider`: Android hardware Back, App Links,
 * edge-to-edge status bar and hiding the launch splash once auth resolves.
 *
 * It renders nothing and every bridge call no-ops on the web, so adding it does not
 * change browser behaviour.
 */
export function NativeShellController() {
  const router = useRouter();
  const pathname = usePathname();
  const { isAuthLoading } = useApp();
  const pathnameRef = useRef(pathname);

  useEffect(() => {
    pathnameRef.current = pathname;
  }, [pathname]);

  useEffect(() => {
    if (!isNativeShell()) return;

    const removeBack = registerBackButtonHandler(() => {
      // Never pop WebView history behind a blocking Force Update or Biometric Lock gate.
      if (
        typeof document !== 'undefined' &&
        document.querySelector('[data-test="force-update-screen"], [data-test="biometric-lock-screen"]')
      ) {
        void exitOrMinimizeApp();
        return;
      }

      // A sheet or dialog is the topmost thing on screen: Back closes it first.
      if (closeTopmostDialog()) return;

      const current = normalizePathname(pathnameRef.current);
      if (current && current !== '/' && current !== '/login') {
        if (typeof window !== 'undefined' && window.history.length > 1) {
          router.back();
        } else {
          router.replace('/');
        }
        return;
      }

      void exitOrMinimizeApp();
    });

    const removeUrlOpen = registerAppUrlOpenHandler((url) => {
      const target = mapDeepLinkToAppPath(url);
      if (target) router.push(target);
    });

    return () => {
      removeBack();
      removeUrlOpen();
    };
  }, [router]);

  useEffect(() => {
    if (!isNativeShell() || typeof window === 'undefined') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => void configureNativeStatusBar(media.matches);
    apply();
    media.addEventListener?.('change', apply);
    return () => media.removeEventListener?.('change', apply);
  }, []);

  useEffect(() => {
    if (!isNativeShell() || isAuthLoading) return;
    void hideNativeSplash();
  }, [isAuthLoading]);

  return null;
}
