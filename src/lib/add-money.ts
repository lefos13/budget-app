/**
 * Pure rules of the one "Πρόσθεσε χρήματα" action: money coming from outside the app goes either to
 * ONE month's budget or into savings. No React, no I/O — the dialog asks, this file decides which
 * existing route receives the request, so the two destinations cannot drift.
 *
 * Both destinations are outside money: a month bonus never changes `Wallet.monthlyBudget`
 * (`src/lib/month-bonus.ts`), and a savings adjustment-in never touches the month's budget
 * (`src/lib/savings.ts`). Only the deposit path ("Βάλε χρήματα", from this month's budget) does.
 */

/** «Για αυτόν τον μήνα» | «Στην αποταμίευση» χωρίς στόχο | «Στην αποταμίευση» με στόχο. */
export type AddMoneyDestination = 'MONTH' | 'GENERAL' | 'GOAL';

export interface AddMoneyInput {
  walletId: string;
  destination: AddMoneyDestination;
  amount: number;
  /** Month the bonus belongs to ('YYYY-MM'); ignored by the savings destinations. */
  month: string;
  /** Optional label of a month addition ("Μπόνους Χριστουγέννων"). */
  label?: string;
  /** Optional note of a savings movement. */
  note?: string;
  /** General savings bucket: required for the GENERAL destination. */
  generalId?: string | null;
  /** Chosen goal bucket: required for the GOAL destination. */
  goalId?: string | null;
}

export interface AddMoneyRequest {
  path: string;
  body: Record<string, unknown>;
}

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * The request for the chosen destination, or null when the form is not complete (no amount, no month,
 * no bucket) — the dialog never sends a half-built request. `label`/`note` are trimmed; an empty one
 * is left out so the stored row has none.
 */
export function addMoneyRequest(input: AddMoneyInput): AddMoneyRequest | null {
  const amount = Math.round(input.amount * 100) / 100;
  if (!Number.isFinite(amount) || amount <= 0) return null;

  if (input.destination === 'MONTH') {
    if (!input.walletId || !MONTH_KEY.test(input.month)) return null;
    const label = input.label?.trim();
    return {
      path: `/api/wallets/${input.walletId}/bonuses`,
      body: { amount, month: input.month, ...(label ? { label } : {}) },
    };
  }

  const bucketId =
    input.destination === 'GENERAL' ? input.generalId : input.destination === 'GOAL' ? input.goalId : null;
  if (!bucketId) return null;
  const note = input.note?.trim();
  return {
    path: `/api/savings/${bucketId}/adjust`,
    body: { direction: 'IN', amount, note: note || null },
  };
}
