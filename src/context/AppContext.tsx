'use client';

import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { isValidMonthKey, getCurrentMonthKey, addMonthsToKey } from '@/lib/month';
import { displayInvoiceStatus, userTodayCalendarDateKey, type CalendarDate } from '@/lib/calendar-date';
import { MonthProjection } from '@/lib/month-projection';
import type { UpcomingPaymentsModel } from '@/lib/upcoming-payments';
import type { MonthSummary } from '@/lib/month-summary';
import { useTranslation } from '@/context/LanguageContext';
import type { AddFormKind, RepeatValue } from '@/lib/add-form';
import type { AddMoneyDestination } from '@/lib/add-money';
import { shouldRedirectAuthedAwayFrom, isPublicPath, isLandingView, safeNextPath, authHref } from '@/lib/navigation';
import { apiFetch, hydrateSessionToken, storeSessionToken } from '@/lib/api-client';
import { isNativeShell } from '@/lib/native-bridge';
import { clearBiometricPreferences } from '@/lib/biometric';

export interface User {
  id: string;
  name: string;
  email: string;
  avatarUrl: string | null;
}

export interface WalletInvite {
  id: string;
  code: string;
  role?: string;
  expiresAt?: string | null;
  createdAt: string;
}

export interface ActivityLogItem {
  id: string;
  action: string;
  details: string;
  timestamp: string;
  userId?: string | null;
  user?: User | null;
}

export interface WalletSummary {
  id: string;
  name: string;
  currency: string;
  monthlyBudget: number;
  color: string;
  icon: string;
  userRole: string;
  members: { id: string; role: string; user: User }[];
  categories: { id: string; name: string; color: string; icon: string; monthlyLimit: number | null }[];
  invites?: WalletInvite[];
  activityLogs?: ActivityLogItem[];
  _count?: { expenses: number; invoices: number };
}

export interface CategoryWithSpent {
  id: string;
  name: string;
  icon: string;
  color: string;
  monthlyLimit: number | null;
  spent: number;
  /** Upcoming payments in this category still to settle (including carry-over). */
  stillDue: number;
  percentage: number;
}

export interface ExpenseItem {
  id: string;
  walletId: string;
  userId: string;
  categoryId: string | null;
  title: string;
  amount: number;
  /** Part of the amount paid from a savings bucket (does not count against the month's budget). */
  savingsFundedAmount?: number;
  date: string;
  notes: string | null;
  isRecurring: boolean;
  /** Set when settling a bill or subscription created this expense. */
  invoiceId?: string | null;
  /** Set when marking a planned expense as spent created this expense. */
  plannedSource?: { id: string } | null;
  category: { id: string; name: string; color: string; icon: string } | null;
  /** Null when the author deleted their account: rendered as "Former member" / «Πρώην μέλος». */
  user: User | null;
}

export interface InvoiceItem {
  id: string;
  walletId: string;
  userId: string;
  categoryId: string | null;
  title: string;
  seriesId: string;
  amount: number;
  type?: 'BILL' | 'SUBSCRIPTION' | string;
  dueDate: string;
  status: 'PENDING' | 'PAID' | 'OVERDUE';
  /** Derived from the shared date rule; never read from the stored status. */
  overdue?: boolean;
  isRecurring: boolean;
  recurrenceInterval: string;
  reminderDaysBefore: number;
  invoiceNumber: string | null;
  /** Greek DIAS payment reference (25 characters), when the bill has one. */
  rfCode?: string | null;
  notes: string | null;
  paidAt: string | null;
  paidByUser?: User | null;
  category: { id: string; name: string; color: string; icon: string } | null;
}

export interface PlannedExpenseItem {
  id: string;
  walletId: string;
  userId: string;
  categoryId: string | null;
  title: string;
  amount: number;
  expectedDate: string;
  trackFromMonth?: string | null;
  notes: string | null;
  /** Greek DIAS payment reference (25 characters), when the payment has one. */
  rfCode?: string | null;
  status: 'PENDING' | 'REALIZED';
  realizedExpenseId: string | null;
  savingsBucketId?: string | null;
  savingsBucket?: { id: string; name: string; color: string; status: string } | null;
  category: { id: string; name: string; color: string; icon: string } | null;
  createdAt?: string;
}

export interface MonthBonusItem {
  id: string;
  monthKey: string;
  amount: number;
  label: string | null;
  createdAt: string;
  /** Null when the member who added it deleted their account. */
  user: { id: string; name: string } | null;
}

export interface WalletDetailData {
  wallet: WalletSummary;
  userRole: string;
  currentUser: User;
  month: string;
  monthExpenses: ExpenseItem[];
  bonuses: MonthBonusItem[];
  plannedExpenses: PlannedExpenseItem[];
  metrics: {
    monthlyBudget: number;
    totalSpentMonth: number;
    remainingBudget: number;
    savings: { deposited: number; savingsDue: number; boost: number };
    bonus: number;
    pendingCount: number;
    overdueCount: number;
    paidCount: number;
    projection: MonthProjection;
    /** One month summary: every money figure the screens show comes from here. */
    summary: MonthSummary;
  };
  categories: CategoryWithSpent[];
  recentExpenses: ExpenseItem[];
  invoices: InvoiceItem[];
  /** The upcoming-payments read model: the only source for overdue and due soon. */
  upcomingPayments: UpcomingPaymentsModel;
  /** Today's calendar date in the user's timezone; every overdue/due-soon decision uses it. */
  today: CalendarDate;
}

export type AuthMode = 'mock' | 'normal';

interface AppContextType {
  currentUser: User | null;
  isAuthLoading: boolean;
  users: User[];
  setCurrentUser: (user: User) => void;
  updateCurrentUser: (user: User) => void;
  wallets: WalletSummary[];
  activeWalletId: string | null;
  setActiveWalletId: (id: string) => void;
  walletData: WalletDetailData | null;
  isLoading: boolean;
  refreshWallet: () => Promise<void>;
  refreshWallets: () => Promise<void>;
  // Month state
  selectedMonth: string;
  setSelectedMonth: (key: string) => void;
  goToPrevMonth: () => void;
  goToNextMonth: () => void;
  goToCurrentMonth: () => void;
  // Auth & Dual Mode
  authMode: AuthMode;
  setAuthMode: (mode: AuthMode) => void;
  logout: (options?: { next?: string }) => Promise<void>;
  // Modals
  isAddExpenseOpen: boolean;
  setIsAddExpenseOpen: (open: boolean) => void;
  editingExpense: ExpenseItem | null;
  editingPlannedExpense: PlannedExpenseItem | null;
  openEditExpense: (expense: ExpenseItem) => void;
  openEditPlannedExpense: (planned: PlannedExpenseItem) => void;
  isAddInvoiceOpen: boolean;
  setIsAddInvoiceOpen: (open: boolean) => void;
  editingInvoice: InvoiceItem | null;
  openEditInvoice: (invoice: InvoiceItem) => void;
  modalInitialDate: string | null;
  modalInitialExpenseKind: 'ACTUAL' | 'PLANNED' | null;
  modalInitialType: 'BILL' | 'SUBSCRIPTION' | null;
  /** Open the invoice modal with "recurring" pre-checked (used by the Recurring payments page). */
  modalInitialRecurring: boolean;
  /** The one add form (shell +, page buttons). `null` while closed. */
  addForm: AddFormPreset | null;
  openAddForm: (preset?: AddFormPreset) => void;
  closeAddForm: () => void;
  /** The one "Πρόσθεσε χρήματα" dialog (month bonus or savings). `null` while closed. */
  addMoney: AddMoneyPreset | null;
  openAddMoney: (preset?: AddMoneyPreset) => void;
  closeAddMoney: () => void;
  openAddExpense: (dateStr?: string, kind?: 'ACTUAL' | 'PLANNED') => void;
  openAddInvoice: (dateStr?: string, type?: 'BILL' | 'SUBSCRIPTION', recurring?: boolean) => void;
  isInviteOpen: boolean;
  setIsInviteOpen: (open: boolean) => void;
  isNewWalletOpen: boolean;
  setIsNewWalletOpen: (open: boolean) => void;
  // Trigger toast
  toastMessage: string | null;
  /** A toast may carry one action (Αναίρεση); it stays longer so it can be reached. */
  showToast: (msg: string, action?: ToastAction) => void;
}

export interface ToastAction {
  label: string;
  onAction: () => void | Promise<void>;
}

export interface AddMoneyPreset {
  /** Where the money goes: «Για αυτόν τον μήνα» (default) or «Στην αποταμίευση». */
  destination?: AddMoneyDestination;
  /** Goal to pre-select on the savings destination. */
  bucketId?: string | null;
}

export interface AddFormPreset {
  kind?: AddFormKind;
  repeat?: RepeatValue;
  /** Calendar date key ('YYYY-MM-DD'); today when omitted. */
  date?: string;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

function subscribeAuthMode(callback: () => void) {
  window.addEventListener('storage', callback);
  return () => window.removeEventListener('storage', callback);
}

// Production servers reject mock auth (see src/lib/session.ts), so the client never offers it there.
// Keep the default pure (env-only) so `getAuthModeServerSnapshot` never reads `window` during SSR hydration.
function getDefaultAuthMode(): AuthMode {
  if (process.env.NEXT_PUBLIC_MOBILE_SHELL === 'true') return 'normal';
  if (process.env.NODE_ENV === 'production') return 'normal';
  return process.env.NEXT_PUBLIC_AUTH_MODE === 'normal' ? 'normal' : 'mock';
}

function getAuthModeSnapshot(): AuthMode {
  if (isNativeShell() || process.env.NEXT_PUBLIC_MOBILE_SHELL === 'true') return 'normal';
  if (typeof window === 'undefined' || process.env.NODE_ENV === 'production') {
    return getDefaultAuthMode();
  }
  const savedMode = localStorage.getItem('aura_auth_mode') as AuthMode | null;
  if (savedMode === 'mock' || savedMode === 'normal') return savedMode;
  return getDefaultAuthMode();
}

function getAuthModeServerSnapshot(): AuthMode {
  return getDefaultAuthMode();
}

function subscribeMonth(callback: () => void) {
  window.addEventListener('storage', callback);
  return () => window.removeEventListener('storage', callback);
}

function getSelectedMonthSnapshot(): string {
  if (typeof window === 'undefined') {
    return getCurrentMonthKey();
  }
  const savedMonth = localStorage.getItem('aura_selected_month');
  if (savedMonth && isValidMonthKey(savedMonth)) {
    return savedMonth;
  }
  return getCurrentMonthKey();
}

function getSelectedMonthServerSnapshot(): string {
  return getCurrentMonthKey();
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { t } = useTranslation();

  const storeAuthMode = React.useSyncExternalStore(
    subscribeAuthMode,
    getAuthModeSnapshot,
    getAuthModeServerSnapshot
  );

  const [activeAuthMode, setActiveAuthMode] = useState<AuthMode | null>(null);
  const authMode = activeAuthMode ?? storeAuthMode;

  const storeSelectedMonth = React.useSyncExternalStore(
    subscribeMonth,
    getSelectedMonthSnapshot,
    getSelectedMonthServerSnapshot
  );

  const [activeSelectedMonth, setActiveSelectedMonth] = useState<string | null>(null);
  const selectedMonth = activeSelectedMonth ?? storeSelectedMonth;

  const setSelectedMonth = useCallback((key: string) => {
    if (!isValidMonthKey(key)) return;
    setActiveSelectedMonth(key);
    if (typeof window !== 'undefined') {
      localStorage.setItem('aura_selected_month', key);
      window.dispatchEvent(new Event('storage'));
    }
  }, []);

  const goToPrevMonth = useCallback(() => {
    setSelectedMonth(addMonthsToKey(selectedMonth, -1));
  }, [selectedMonth, setSelectedMonth]);

  const goToNextMonth = useCallback(() => {
    setSelectedMonth(addMonthsToKey(selectedMonth, 1));
  }, [selectedMonth, setSelectedMonth]);

  const goToCurrentMonth = useCallback(() => {
    setSelectedMonth(getCurrentMonthKey());
  }, [setSelectedMonth]);

  const [currentUser, setCurrentUserState] = useState<User | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [wallets, setWallets] = useState<WalletSummary[]>([]);
  const [activeWalletId, setActiveWalletIdState] = useState<string | null>(null);
  const activeWalletIdRef = useRef<string | null>(null);

  useEffect(() => {
    activeWalletIdRef.current = activeWalletId;
  }, [activeWalletId]);
  const [walletData, setWalletData] = useState<WalletDetailData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthLoading, setIsAuthLoading] = useState(true);

  const [isAddExpenseOpen, setIsAddExpenseOpenState] = useState(false);
  const [editingExpense, setEditingExpense] = useState<ExpenseItem | null>(null);
  const [editingPlannedExpense, setEditingPlannedExpense] = useState<PlannedExpenseItem | null>(null);
  const [isAddInvoiceOpen, setIsAddInvoiceOpenState] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<InvoiceItem | null>(null);
  const [modalInitialDate, setModalInitialDate] = useState<string | null>(null);
  const [modalInitialExpenseKind, setModalInitialExpenseKind] = useState<'ACTUAL' | 'PLANNED' | null>(null);
  const [modalInitialType, setModalInitialType] = useState<'BILL' | 'SUBSCRIPTION' | null>(null);
  const [modalInitialRecurring, setModalInitialRecurring] = useState(false);
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [isNewWalletOpen, setIsNewWalletOpen] = useState(false);

  const setIsAddExpenseOpen = useCallback((open: boolean) => {
    setIsAddExpenseOpenState(open);
    if (!open) {
      setModalInitialDate(null);
      setModalInitialExpenseKind(null);
      setEditingExpense(null);
      setEditingPlannedExpense(null);
    }
  }, []);

  const setIsAddInvoiceOpen = useCallback((open: boolean) => {
    setIsAddInvoiceOpenState(open);
    if (!open) {
      setModalInitialDate(null);
      setModalInitialType(null);
      setModalInitialRecurring(false);
      setEditingInvoice(null);
    }
  }, []);

  const [addForm, setAddForm] = useState<AddFormPreset | null>(null);
  const openAddForm = useCallback((preset: AddFormPreset = {}) => setAddForm(preset), []);
  const closeAddForm = useCallback(() => setAddForm(null), []);

  /*
   * The one "Πρόσθεσε χρήματα" dialog. Opening it closes the add form (one sheet at a time), so the
   * add form's own entry point can hand over without stacking two dialogs.
   */
  const [addMoney, setAddMoney] = useState<AddMoneyPreset | null>(null);
  const openAddMoney = useCallback((preset: AddMoneyPreset = {}) => {
    setAddForm(null);
    setAddMoney(preset);
  }, []);
  const closeAddMoney = useCallback(() => setAddMoney(null), []);

  /* Old entry points keep their signatures but all open the one add form. */
  const openAddExpense = useCallback((dateStr?: string, kind?: 'ACTUAL' | 'PLANNED') => {
    setAddForm({ date: dateStr, kind: kind === 'PLANNED' ? 'TO_PAY' : 'DONE' });
  }, []);

  const openEditExpense = useCallback((expense: ExpenseItem) => {
    setEditingExpense(expense);
    setEditingPlannedExpense(null);
    setIsAddExpenseOpenState(true);
  }, []);

  const openEditPlannedExpense = useCallback((planned: PlannedExpenseItem) => {
    setEditingPlannedExpense(planned);
    setEditingExpense(null);
    setIsAddExpenseOpenState(true);
  }, []);

  const openAddInvoice = useCallback((dateStr?: string, type?: 'BILL' | 'SUBSCRIPTION', recurring = false) => {
    setAddForm({ date: dateStr, kind: 'TO_PAY', repeat: recurring || type === 'SUBSCRIPTION' ? 'MONTHLY' : 'NONE' });
  }, []);

  const openEditInvoice = useCallback((invoice: InvoiceItem) => {
    setEditingInvoice(invoice);
    setIsAddInvoiceOpenState(true);
  }, []);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastAction, setToastAction] = useState<ToastAction | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string, action?: ToastAction) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToastMessage(msg);
    setToastAction(action ?? null);
    toastTimer.current = setTimeout(() => {
      setToastMessage(null);
      setToastAction(null);
    }, action ? 8000 : 4000);
  }, []);

  const getHeaders = useCallback(() => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (currentUser?.id) {
      headers['x-user-id'] = currentUser.id;
    }
    return headers;
  }, [currentUser]);

  // Load user asynchronously when authMode changes
  useEffect(() => {
    let isMounted = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIsAuthLoading(true);
    async function initUser() {
      try {
        if (authMode === 'normal') {
          // Native shells keep the Bearer token outside the WebView; load it before asking who we are.
          if (isNativeShell()) await hydrateSessionToken();
          const res = await apiFetch('/api/auth/me', { credentials: 'include' });
          if (res.ok) {
            const data = await res.json();
            if (isMounted) setCurrentUserState(data.user || null);
          } else {
            if (isMounted) setCurrentUserState(null);
          }
        } else {
          const res = await apiFetch('/api/users');
          if (res.ok) {
            const data = await res.json();
            if (isMounted) {
              setUsers(data.users || []);
              const savedUserId = typeof window !== 'undefined' ? localStorage.getItem('aura_active_user_id') : null;
              const found = data.users.find((u: User) => u.id === savedUserId);
              setCurrentUserState(found || data.users[0] || null);
            }
          }
        }
      } catch (err) {
        console.error('Failed to load user:', err);
      } finally {
        if (isMounted) {
          setIsLoading(false);
          setIsAuthLoading(false);
        }
      }
    }
    void initUser();
    return () => {
      isMounted = false;
    };
  }, [authMode]);

  // Route protection in Normal mode
  useEffect(() => {
    if (isAuthLoading) return;
    if (authMode === 'normal') {
      const landing = isLandingView({
        pathname,
        authMode,
        isAuthLoading,
        hasUser: !!currentUser,
        isNative: isNativeShell(),
      });
      if (!currentUser && !landing && !isPublicPath(pathname)) {
        router.push(authHref('login', pathname));
      } else if (currentUser && shouldRedirectAuthedAwayFrom(pathname)) {
        router.push(safeNextPath(new URLSearchParams(window.location.search).get('next')));
      }
    }
  }, [authMode, currentUser, isAuthLoading, pathname, router]);

  const setAuthMode = (mode: AuthMode) => {
    setActiveAuthMode(mode);
    if (typeof window !== 'undefined') {
      localStorage.setItem('aura_auth_mode', mode);
      window.dispatchEvent(new Event('storage'));
    }
    showToast(
      mode === 'normal'
        ? t('auth.switchedToNormal')
        : t('auth.switchedToMock')
    );
  };

  const logout = async (options?: { next?: string }) => {
    const nextPath = options?.next;
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      // Native shells keep the Bearer token themselves; drop it on sign-out.
      storeSessionToken(null);
      // A biometric entry lock belongs to the account that enabled it, not the next one.
      clearBiometricPreferences();
      setCurrentUserState(null);
      setWalletData(null);
      setWallets([]);
      setActiveWalletIdState(null);
      activeWalletIdRef.current = null;
      if (typeof window !== 'undefined') {
        localStorage.removeItem('aura_active_user_id');
        localStorage.removeItem('aura_active_wallet_id');
      }
      showToast(t('auth.loggedOutSuccess'));
      if (authMode === 'normal' && nextPath) {
        router.push(authHref('login', nextPath));
      } else {
        router.push(authMode === 'normal' ? '/' : '/login');
      }
    }
  };

  const setCurrentUser = (user: User) => {
    setCurrentUserState(user);
    if (typeof window !== 'undefined') {
      localStorage.setItem('aura_active_user_id', user.id);
    }
  };

  const updateCurrentUser = useCallback((user: User) => {
    setCurrentUserState(user);
    setUsers((prev) => prev.map((u) => (u.id === user.id ? user : u)));
  }, []);

  const setActiveWalletId = (id: string) => {
    setActiveWalletIdState(id);
    activeWalletIdRef.current = id;
    if (typeof window !== 'undefined') {
      localStorage.setItem('aura_active_wallet_id', id);
    }
  };

  // Fetch wallets when currentUser changes
  const refreshWallets = useCallback(async () => {
    if (!currentUser) return;
    try {
      const res = await apiFetch('/api/wallets', {
        headers: getHeaders(),
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        const walletList: WalletSummary[] = data.wallets || [];
        setWallets(walletList);

        const savedWalletId = typeof window !== 'undefined' ? localStorage.getItem('aura_active_wallet_id') : null;
        const currentValidId =
          activeWalletIdRef.current && walletList.some((w: WalletSummary) => w.id === activeWalletIdRef.current)
            ? activeWalletIdRef.current
            : null;
        const savedValidId =
          savedWalletId && walletList.some((w: WalletSummary) => w.id === savedWalletId)
            ? savedWalletId
            : null;

        const targetId = currentValidId || savedValidId || (walletList.length > 0 ? walletList[0].id : null);

        setActiveWalletIdState(targetId);
        activeWalletIdRef.current = targetId;
        if (typeof window !== 'undefined') {
          if (targetId) {
            localStorage.setItem('aura_active_wallet_id', targetId);
          } else {
            localStorage.removeItem('aura_active_wallet_id');
          }
        }
      }
    } catch (err) {
      console.error('Failed to load wallets:', err);
    }
  }, [currentUser, getHeaders]);

  useEffect(() => {
    if (!currentUser) return;
    let isMounted = true;
    const loadWallets = async () => {
      if (isMounted) {
        await refreshWallets();
      }
    };
    void loadWallets();
    return () => {
      isMounted = false;
    };
  }, [currentUser, refreshWallets]);

  const walletRequestCounterRef = useRef(0);

  // Fetch active wallet data
  const refreshWallet = useCallback(async () => {
    if (!activeWalletId) {
      setWalletData(null);
      setIsLoading(false);
      return;
    }
    const requestId = ++walletRequestCounterRef.current;
    try {
      setIsLoading(true);
      // The client owns "today": the user's calendar date, never the server clock.
      const clientToday = userTodayCalendarDateKey();
      const res = await apiFetch(
        `/api/wallets/${activeWalletId}?month=${encodeURIComponent(selectedMonth)}&today=${clientToday}`,
        {
          headers: getHeaders(),
          credentials: 'include',
        }
      );
      if (requestId !== walletRequestCounterRef.current) return;
      if (res.ok) {
        const data = await res.json();
        if (requestId !== walletRequestCounterRef.current) return;
        const today: CalendarDate = data.today ?? clientToday;
        // One derived status per bill, so every screen reads the same overdue state.
        const invoices = (data.invoices ?? []).map((inv: InvoiceItem) => {
          const status = displayInvoiceStatus(inv, today);
          return { ...inv, status, overdue: status === 'OVERDUE' };
        });
        setWalletData({ ...data, today, invoices });
      }
      setIsLoading(false);
    } catch (err) {
      if (requestId !== walletRequestCounterRef.current) return;
      console.error('Failed to fetch wallet details:', err);
      setIsLoading(false);
    }
  }, [activeWalletId, selectedMonth, getHeaders]);

  useEffect(() => {
    let isMounted = true;
    const loadActiveWallet = async () => {
      if (activeWalletId) {
        if (isMounted) {
          await refreshWallet();
        }
      } else {
        if (isMounted) {
          setWalletData(null);
          setIsLoading(false);
        }
      }
    };
    void loadActiveWallet();
    return () => {
      isMounted = false;
    };
  }, [activeWalletId, refreshWallet]);

  return (
    <AppContext.Provider
      value={{
        isAuthLoading,
        currentUser,
        users,
        setCurrentUser,
        updateCurrentUser,
        wallets,
        activeWalletId,
        setActiveWalletId,
        walletData,
        isLoading,
        refreshWallet,
        refreshWallets,
        selectedMonth,
        setSelectedMonth,
        goToPrevMonth,
        goToNextMonth,
        goToCurrentMonth,
        authMode,
        setAuthMode,
        logout,
        isAddExpenseOpen,
        setIsAddExpenseOpen,
        editingExpense,
        editingPlannedExpense,
        openEditExpense,
        openEditPlannedExpense,
        isAddInvoiceOpen,
        setIsAddInvoiceOpen,
        editingInvoice,
        openEditInvoice,
        modalInitialDate,
        modalInitialExpenseKind,
        modalInitialType,
        modalInitialRecurring,
        addForm,
        openAddForm,
        closeAddForm,
        addMoney,
        openAddMoney,
        closeAddMoney,
        openAddExpense,
        openAddInvoice,
        isInviteOpen,
        setIsInviteOpen,
        isNewWalletOpen,
        setIsNewWalletOpen,
        toastMessage,
        showToast,
      }}
    >
      {children}
      {/* Toast Notification: an action (Αναίρεση) is a real 44px button, reachable above the phone bottom bar */}
      {toastMessage && (
        <div
          role="status"
          data-test="toast"
          className="fixed bottom-[calc(var(--app-bottom-bar-h,4rem)+1rem)] md:bottom-6 inset-x-4 sm:inset-x-auto sm:right-6 z-[70] flex items-center gap-3 bg-zinc-900/95 dark:bg-zinc-800/95 backdrop-blur-md border border-zinc-700/80 text-white pl-4 pr-2 py-2 rounded-2xl shadow-2xl animate-in fade-in slide-in-from-bottom-5 sm:max-w-md"
        >
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0 animate-pulse" aria-hidden="true" />
          <p className="min-w-0 flex-1 py-1.5 text-xs sm:text-sm font-semibold line-clamp-2 break-words">{toastMessage}</p>
          {toastAction && (
            <button
              type="button"
              data-test="toast-action"
              onClick={() => {
                const action = toastAction;
                setToastMessage(null);
                setToastAction(null);
                void action.onAction();
              }}
              className="shrink-0 min-h-11 px-4 rounded-xl text-sm font-bold text-indigo-300 hover:bg-white/10 cursor-pointer transition-colors"
            >
              {toastAction.label}
            </button>
          )}
        </div>
      )}
    </AppContext.Provider>
  );
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}
