import type { LucideIcon } from 'lucide-react';
import { Layers, CreditCard, Receipt, Target, Settings } from 'lucide-react';

export type NavLabelKey = 'month' | 'expenses' | 'payments' | 'goals' | 'settings';

export interface NavItem {
  href: string;
  labelKey: NavLabelKey;
  icon: LucideIcon;
  /** Shows the month bar and follows the selected month. */
  monthScoped: boolean;
  /** Has a slot in the phone bottom bar (Settings is reached from the top bar). */
  mobileBar: boolean;
}

/** The five destinations, in menu order. */
export const NAV_ITEMS: NavItem[] = [
  { href: '/', labelKey: 'month', icon: Layers, monthScoped: true, mobileBar: true },
  { href: '/expenses', labelKey: 'expenses', icon: CreditCard, monthScoped: true, mobileBar: true },
  { href: '/payments', labelKey: 'payments', icon: Receipt, monthScoped: true, mobileBar: true },
  { href: '/savings', labelKey: 'goals', icon: Target, monthScoped: false, mobileBar: true },
  { href: '/wallet', labelKey: 'settings', icon: Settings, monthScoped: false, mobileBar: false },
];

export type MobileBarSlot = NavItem | 'add';

/** Phone bottom bar: the four bar destinations with the add button in the middle. */
export const MOBILE_BAR_SLOTS: MobileBarSlot[] = (() => {
  const items = NAV_ITEMS.filter((i) => i.mobileBar);
  const mid = Math.ceil(items.length / 2);
  return [...items.slice(0, mid), 'add', ...items.slice(mid)];
})();

/** Every signed-in app destination (robots/noindex). Old URLs (/alerts, /recurring, /calendar) redirect to Payments. */
export const APP_ROUTE_HREFS: string[] = NAV_ITEMS.map((i) => i.href);

const MONTH_SCOPED_HREFS = new Set<string>(NAV_ITEMS.filter((i) => i.monthScoped).map((i) => i.href));

/**
 * Static export builds with `trailingSlash: true`, so `usePathname()` can report `/payments/`
 * while the registry stores `/payments`. Normalise once here so every route check agrees.
 */
export function normalizePathname(pathname: string | null | undefined): string | null {
  if (typeof pathname !== 'string') return null;
  if (!pathname || pathname.length <= 1) return pathname;
  return pathname.replace(/\/+$/, '') || '/';
}

export function isMonthScopedPath(pathname: string): boolean {
  const clean = normalizePathname(pathname);
  if (!clean) return false;
  return MONTH_SCOPED_HREFS.has(clean);
}

/** Which destination a path belongs to (`/` only matches itself). */
export function isNavItemActive(item: NavItem, pathname: string | null | undefined): boolean {
  const clean = normalizePathname(pathname);
  if (!clean) return false;
  if (item.href === '/') return clean === '/';
  return clean === item.href || clean.startsWith(`${item.href}/`);
}

export type AuthModeId = 'mock' | 'normal';

/**
 * Legal surfaces Play Store requires to be public: the Privacy Policy and the web account-deletion
 * entry. They render for logged-out visitors (minimal public chrome) and for signed-in users.
 */
export const LEGAL_PATHS = ['/privacy', '/delete-account'] as const;

export function isLegalPath(pathname: string | null | undefined): boolean {
  const clean = normalizePathname(pathname);
  return clean === '/privacy' || clean === '/delete-account';
}

export function isAuthPath(pathname: string | null | undefined): boolean {
  const clean = normalizePathname(pathname);
  return (
    clean === '/login' ||
    clean === '/register' ||
    clean === '/forgot-password' ||
    clean === '/reset-password'
  );
}

export function shouldRedirectAuthedAwayFrom(pathname: string | null | undefined): boolean {
  const clean = normalizePathname(pathname);
  return (
    clean === '/login' ||
    clean === '/register' ||
    clean === '/forgot-password'
  );
}

export function isPublicPath(pathname: string | null | undefined): boolean {
  const clean = normalizePathname(pathname);
  if (!clean) return false;
  return (
    isAuthPath(clean) ||
    isLegalPath(clean) ||
    clean === '/invite' ||
    clean.startsWith('/invite/')
  );
}

/** Pages a `next` redirect must never point back to (would loop through auth). */
const AUTH_FLOW_PATHS = new Set(['/login', '/register', '/forgot-password', '/reset-password']);

/**
 * Validates a post-auth redirect target. Only same-origin relative paths pass;
 * anything else (absolute URLs, `//host`, backslash tricks, auth pages) falls back to `/`.
 */
export function safeNextPath(raw: string | null | undefined): string {
  if (typeof raw !== 'string' || !raw.startsWith('/')) return '/';
  if (raw.startsWith('//') || raw.includes('\\') || /[\u0000-\u001f\u007f]/.test(raw)) return '/';
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return '/';
  }
  if (decoded.startsWith('//') || decoded.includes('\\')) return '/';
  const rawPathname = raw.split(/[?#]/)[0];
  const pathname = normalizePathname(rawPathname) ?? rawPathname;
  if (AUTH_FLOW_PATHS.has(pathname)) return '/';
  return raw;
}

export type AuthPageKind = 'login' | 'register' | 'forgot-password';

/** Link to an auth page that returns to `next` afterwards (only kept when it is safe). */
export function authHref(
  kind: AuthPageKind,
  next?: string | null,
  extra?: { email?: string | null }
): string {
  const params = new URLSearchParams();
  const safe = safeNextPath(next);
  if (safe !== '/') params.set('next', safe);
  if (extra?.email) params.set('email', extra.email);
  const query = params.toString();
  return query ? `/${kind}?${query}` : `/${kind}`;
}

export interface NavigationViewState {
  pathname: string | null | undefined;
  authMode: AuthModeId;
  isAuthLoading: boolean;
  hasUser: boolean;
  /** The bundled native shell never shows the public marketing landing. */
  isNative?: boolean;
}

/** Logged-out visitor on `/` in normal mode: public landing page, no app chrome. */
export function isLandingView({
  pathname,
  authMode,
  isAuthLoading,
  hasUser,
  isNative,
}: NavigationViewState): boolean {
  if (isNative) return false;
  return normalizePathname(pathname) === '/' && authMode === 'normal' && !isAuthLoading && !hasUser;
}

/** Normal mode on `/` or public non-auth paths while auth is still resolving: neutral splash, no chrome. */
export function isSplashView({ pathname, authMode, isAuthLoading }: Omit<NavigationViewState, 'hasUser'>): boolean {
  if (authMode !== 'normal' || !isAuthLoading) return false;
  const clean = normalizePathname(pathname);
  return clean === '/' || (isPublicPath(clean) && !isAuthPath(clean));
}

/** Logged-out visitor on a public non-auth path (e.g. `/invite/*`) in normal mode: minimal public header, no app chrome. */
export function isPublicChromeView({ pathname, authMode, isAuthLoading, hasUser }: NavigationViewState): boolean {
  const clean = normalizePathname(pathname);
  return (
    authMode === 'normal' &&
    !isAuthLoading &&
    !hasUser &&
    isPublicPath(clean) &&
    !isAuthPath(clean)
  );
}
