import type { Metadata, Viewport } from 'next';
import { RootDocument } from '@/components/root-document';
import { AppProvider } from '@/context/AppContext';
import { LanguageProvider } from '@/context/LanguageContext';
import { AppShell } from '@/components/app-shell';
import { AddExpenseModal } from '@/components/modals/add-expense-modal';
import { AddInvoiceModal } from '@/components/modals/add-invoice-modal';
import { AddForm } from '@/components/add/add-form';
import { AddMoneyDialog } from '@/components/modals/add-money-dialog';
import { InviteModal } from '@/components/modals/invite-modal';
import { NewWalletModal } from '@/components/modals/new-wallet-modal';
import { NativeShellController } from '@/components/native/native-shell-controller';
import { BiometricLockGate } from '@/components/native/biometric-lock-gate';
import { AppUpdateGate } from '@/components/native/app-update-gate';
import { BankReturnPrompt } from '@/components/rf/bank-return-prompt';
import { PaymentInboxProvider } from '@/context/PaymentInboxContext';

// i18n-ignore: static fallback metadata; document.title is localised client-side
export const metadata: Metadata = {
  title: 'Aura Budget',
  applicationName: 'Aura Budget',
  /* The signed-in app, auth pages and invites are never search results; the landing is `(marketing)`. */
  robots: { index: false, follow: false },
};

/* Edge-to-edge: the native shell draws under the status and navigation bars. */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <RootDocument lang="el">
      <LanguageProvider>
        <AppProvider>
          <NativeShellController />
          <AppUpdateGate>
            <BiometricLockGate>
              <PaymentInboxProvider>
                <AppShell>{children}</AppShell>
                <BankReturnPrompt />
              </PaymentInboxProvider>
            </BiometricLockGate>
            </BiometricLockGate>
          </AppUpdateGate>
          {/* Global Modals */}
          <AddExpenseModal />
          <AddInvoiceModal />
          <AddForm />
          <AddMoneyDialog />
          <InviteModal />
          <NewWalletModal />
        </AppProvider>
      </LanguageProvider>
    </RootDocument>
  );
}
