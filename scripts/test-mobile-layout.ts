import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { en } from '../src/lib/i18n/dictionaries/en';
import { el } from '../src/lib/i18n/dictionaries/el';
import { MOBILE_BAR_SLOTS } from '../src/lib/navigation';
import { lockScroll, unlockScroll } from '../src/lib/scroll-lock';

/*
 * Guards the mobile-layout conventions. Layout itself is verified visually; this
 * script stops regressions that can be seen in source: lists that went back to
 * hand-rolled rows, modals that bypass the shared Dialog, sub-11px text, and the
 * old "Pay" wording for marking a bill as paid.
 *
 * Phase 2 of the mobile sweep appends to MIGRATED_LISTS / MIGRATED_DIALOGS.
 */
const ROOT = path.resolve(__dirname, '..');

const MIGRATED_LISTS = [
  'src/components/payments/payment-row.tsx',
  'src/app/(app)/expenses/page.tsx',
  'src/components/savings/bucket-card.tsx',
];

/* Screens (not rows) the rebuild introduced; each must stay inside the viewport at 320px. */
const REBUILD_SCREENS = [
  'src/app/(app)/page.tsx',
  'src/app/(app)/expenses/page.tsx',
  'src/app/(app)/payments/page.tsx',
  'src/app/(app)/savings/page.tsx',
  'src/app/(app)/wallet/page.tsx',
];

const MIGRATED_DIALOGS = [
  'src/components/savings/deposit-modal.tsx',
  'src/components/modals/add-money-dialog.tsx',
  'src/components/add/add-form.tsx',
  'src/components/expenses/expense-detail-sheet.tsx',
  'src/components/payments/payment-detail-sheet.tsx',
  'src/components/savings/new-goal-modal.tsx',
  'src/components/modals/add-expense-modal.tsx',
  'src/components/modals/add-invoice-modal.tsx',
  'src/components/modals/category-modal.tsx',
  'src/components/modals/import-wallet-modal.tsx',
  'src/components/modals/invite-modal.tsx',
  'src/components/modals/new-wallet-modal.tsx',
  'src/components/savings/move-money-modal.tsx',
  'src/components/savings/adjust-general-modal.tsx',
  'src/components/savings/disposition-modal.tsx',
  'src/components/calendar/ics-export-modal.tsx',
  'src/components/rf/bank-picker-sheet.tsx',
  'src/components/rf/bank-return-prompt.tsx',
  'src/components/inbox/payment-inbox-sheet.tsx',
];

const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function appSourceFiles(dir = path.join(ROOT, 'src')): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'landing' ? [] : appSourceFiles(full);
    return entry.name.endsWith('.tsx') ? [path.relative(ROOT, full)] : [];
  });
}

function run() {
  console.log('🧪 Starting mobile layout guard suite...\n');

  assert.equal(en.common.markPaid, 'Mark paid');
  assert.equal(el.common.markPaid, 'Εξόφληση');
  const oldPayLabel = /common\.pay\b|markAsPaidAction|unpaidBanner\.markPaid\b|bills\.markAsPaid\b/;
  const stillUsingOldLabel = appSourceFiles().filter((f) => oldPayLabel.test(read(f)));
  assert.deepEqual(stillUsingOldLabel, [], 'bills are marked paid with "Mark paid / Εξόφληση" everywhere');
  console.log('✓ Test 1: one "Mark paid / Εξόφληση" label');

  const barLabels = (dict: typeof el | typeof en) =>
    MOBILE_BAR_SLOTS.map((slot) => (slot === 'add' ? '+' : dict.nav[slot.labelKey]));
  assert.deepEqual(barLabels(el), ['Μήνας', 'Έξοδα', '+', 'Πληρωμές', 'Στόχοι']);
  assert.deepEqual(barLabels(en), ['Month', 'Expenses', '+', 'Payments', 'Goals']);
  console.log('✓ Test 2: bottom bar is Μήνας · Έξοδα · + · Πληρωμές · Στόχοι');

  /* The bar reserves its height plus the home-indicator inset; content and sheets stay clear of it. */
  const css = read('src/app/globals.css');
  assert.match(css, /--app-bottom-bar-h:\s*[\d.]+rem/);
  const bar = read('src/components/shell/mobile-bottom-bar.tsx');
  assert.match(bar, /h-\[var\(--app-bottom-bar-h\)\]/, 'bar row height comes from the shared variable');
  assert.match(bar, /env\(safe-area-inset-bottom/, 'bar pads the home indicator');
  assert.match(bar, /\bz-40\b/, 'bar sits under dialogs (z-50)');
  assert.match(read('src/components/ui/dialog.tsx'), /\bz-50\b/);
  assert.match(read('src/components/ui/dialog.tsx'), /createPortal\(/, 'dialogs portal to document.body above nav bars');
  assert.match(
    read('src/components/app-shell.tsx'),
    /pb-\[calc\(var\(--app-bottom-bar-h\)\+[\d.]+rem\+env\(safe-area-inset-bottom/,
    'main content reserves the bar height and the inset'
  );
  assert.doesNotMatch(read('src/components/month-switcher.tsx'), /month\.today\b/, 'one "back to this month" action');
  console.log('✓ Test 2b: bottom bar never covers content or a sheet\'s actions');

  for (const file of MIGRATED_LISTS) {
    const src = read(file);
    assert.match(src, /from '@\/components\/ui\/item-row'/, `${file} renders rows with ItemRow`);
    assert.doesNotMatch(src, /text-\[(9|10|11)px\]/, `${file} uses text-chip/text-xs, not raw sub-12px sizes`);
  }
  console.log('✓ Test 3: migrated lists use ItemRow and the text-size floor');

  for (const file of MIGRATED_DIALOGS) {
    const src = read(file);
    assert.match(src, /from '@\/components\/ui\/dialog'/, `${file} renders through Dialog`);
    assert.doesNotMatch(src, /fixed inset-0/, `${file} has no hand-rolled overlay`);
  }
  console.log('✓ Test 4: migrated modals use Dialog');

  for (const file of REBUILD_SCREENS) {
    const src = read(file);
    assert.doesNotMatch(src, /text-\[(9|10|11)px\]/, `${file} uses the text-size floor`);
    assert.doesNotMatch(src, /\bmin-w-max\b|\bw-max\b/, `${file} never forces its intrinsic width`);
    for (const match of src.matchAll(/\b(?:w|min-w)-\[(\d+)px\]/g)) {
      assert.ok(Number(match[1]) <= 300, `${file}: fixed ${match[0]} would overflow a 320px phone`);
    }
  }
  console.log('✓ Test 4b: every rebuilt screen uses the text floor and no phone-breaking fixed width');

  /* Amounts are the one thing on a money row that must never clip: no ellipsis, no hidden overflow. */
  const itemRow = read('src/components/ui/item-row.tsx');
  const amountLine = itemRow.split('\n').find((line) => line.includes('item-row__amount'));
  assert.ok(amountLine, 'ItemRow renders an amount cell');
  assert.match(amountLine!, /tabular-nums/, 'amounts line up in tabular figures');
  assert.match(amountLine!, /break-words/, 'a very large amount wraps instead of being cut off');
  assert.doesNotMatch(amountLine!, /truncate|ellipsis|overflow-hidden|line-clamp|whitespace-nowrap/, 'amounts are never clipped');
  assert.doesNotMatch(
    read('src/app/globals.css'),
    /\.item-row__amount\s*\{[^}]*overflow/,
    'the amount cell has no overflow clipping'
  );
  console.log('✓ Test 4c: amounts never truncate (no ellipsis or clipped amount cell)');

  /* Touch targets: 44px below sm on every shared control, 52px for the phone add button. */
  assert.match(itemRow, /min-h-11 sm:min-h-8/, 'row primary actions are 44px on touch');
  assert.match(itemRow, /size-11 sm:size-9/, 'row icon buttons are 44px on touch');
  const dialog = read('src/components/ui/dialog.tsx');
  assert.match(dialog, /size-11 sm:size-9/, 'the dialog close button is 44px on touch');
  assert.match(dialog, /min-h-11/, 'dialog footer actions are 44px on touch');
  assert.match(bar, /size-\[52px\]/, 'the phone + button is 52px');
  assert.doesNotMatch(css, /html\s*\{[^}]*font-size:\s*\d+px/, 'text size follows the reader\'s setting');
  console.log('✓ Test 4d: every shared control is a thumb-sized target');

  /* Play Store legal surfaces: public, bilingual, and as strict about touch targets and overflow. */
  const LEGAL_SCREENS = [
    'src/app/(app)/privacy/page.tsx',
    'src/app/(app)/delete-account/page.tsx',
    'src/components/account/account-deletion-card.tsx',
    'src/components/legal/legal-footer-links.tsx',
  ];
  for (const file of LEGAL_SCREENS) {
    const src = read(file);
    assert.doesNotMatch(src, /text-\[(9|10|11)px\]/, `${file} uses the text-size floor`);
    assert.doesNotMatch(src, /\bmin-w-max\b|\bw-max\b/, `${file} never forces its intrinsic width`);
    assert.doesNotMatch(src, /fixed inset-0/, `${file} does not hand-roll an overlay`);
    for (const match of src.matchAll(/\b(?:w|min-w)-\[(\d+)px\]/g)) {
      assert.ok(Number(match[1]) <= 300, `${file}: fixed ${match[0]} would overflow a 320px phone`);
    }
  }
  assert.doesNotMatch(read('src/app/(app)/privacy/page.tsx'), /useApp\(/, 'the policy reads without an account');
  assert.match(read('src/app/(app)/privacy/page.tsx'), /t\('privacy\./, 'the policy text comes from the dictionaries');
  assert.match(
    read('src/app/(app)/delete-account/page.tsx'),
    /AccountDeletionCard/,
    'the public deletion page uses the same confirmed-deletion form as Profile'
  );
  assert.match(
    read('src/components/account/account-deletion-card.tsx'),
    /t\('deleteAccount\.deleteButton'\)/,
    'the deletion form localizes its action'
  );
  assert.match(
    read('src/components/account/account-deletion-card.tsx'),
    /min-h-11/,
    'the destructive action is a thumb-sized target'
  );
  const profilePage = read('src/app/(app)/profile/page.tsx');
  assert.match(profilePage, /AccountDeletionCard/, 'Profile carries the deletion section');
  assert.match(profilePage, /<LegalFooterLinks\b/, 'Profile reuses the shared legal footer');
  assert.doesNotMatch(
    profilePage,
    /href="\/(?:privacy|delete-account)"/,
    'Profile does not duplicate the inline legal links'
  );
  for (const authPage of [
    'src/app/(app)/login/page.tsx',
    'src/app/(app)/register/page.tsx',
    'src/app/(app)/forgot-password/page.tsx',
    'src/app/(app)/reset-password/page.tsx',
  ]) {
    assert.match(read(authPage), /LegalFooterLinks/, `${authPage} links the privacy policy`);
  }
  assert.match(
    read('src/components/legal/legal-footer-links.tsx'),
    /href="\/privacy"/,
    'the shared auth footer links the policy'
  );
  assert.match(
    read('src/components/legal/legal-footer-links.tsx'),
    /href="\/delete-account"/,
    'the shared auth footer links the web deletion page'
  );
  console.log('✓ Test 4e: legal pages are public, localized and phone-safe');

  /* A stacked dialog and its parent can unmount in the same commit, parent first. */
  const body = { overflow: 'auto' };
  lockScroll(body); // parent dialog
  lockScroll(body); // stacked dialog
  assert.equal(body.overflow, 'hidden');
  unlockScroll(body); // parent cleanup runs first
  assert.equal(body.overflow, 'hidden', 'page stays locked while a dialog is still open');
  unlockScroll(body); // stacked cleanup
  assert.equal(body.overflow, 'auto', 'closing the last dialog restores page scroll');
  console.log('✓ Test 5: scroll lock survives stacked dialogs closing together');

  console.log('\n✅ Mobile layout guards passed');
}

run();
