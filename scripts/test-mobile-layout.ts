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
  'src/components/upcoming-bills-card.tsx',
  'src/components/calendar/bills-list-view.tsx',
  'src/app/(app)/expenses/page.tsx',
  'src/components/recent-expenses-card.tsx',
  'src/components/calendar/day-agenda-drawer.tsx',
  'src/components/recurring/recurring-payments-section.tsx',
];

const MIGRATED_DIALOGS = [
  'src/components/savings/deposit-modal.tsx',
  'src/components/modals/add-bonus-modal.tsx',
  'src/components/modals/add-expense-modal.tsx',
  'src/components/modals/add-invoice-modal.tsx',
  'src/components/modals/category-modal.tsx',
  'src/components/modals/import-wallet-modal.tsx',
  'src/components/modals/invite-modal.tsx',
  'src/components/modals/new-wallet-modal.tsx',
  'src/components/savings/save-for-this-modal.tsx',
  'src/components/savings/move-money-modal.tsx',
  'src/components/savings/adjust-general-modal.tsx',
  'src/components/savings/disposition-modal.tsx',
  'src/components/calendar/ics-export-modal.tsx',
  'src/components/calendar/day-agenda-drawer.tsx',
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
