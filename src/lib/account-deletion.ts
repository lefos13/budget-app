/**
 * Account deletion rules (ADR-0003), pure TypeScript.
 *
 * Hard-deleting an account must never leave a **Shared budget** without an owner, nor erase the
 * figures the remaining members rely on:
 *  - a budget the account alone belongs to is deleted with it,
 *  - a budget where it is the sole `OWNER` and others still belong blocks the deletion,
 *  - every other budget keeps its history, with the author shown as «Πρώην μέλος» / "Former member".
 */

export interface DeletionMembership {
  walletId: string;
  walletName: string;
  /** `OWNER` | `MEMBER` | `VIEWER`. */
  role: string;
  /** Members in that budget, including the deleting account. */
  memberCount: number;
  /** Owners of that budget, including the deleting account when it is one. */
  ownerCount: number;
}

export interface BlockedBudget {
  id: string;
  name: string;
}

export interface DeletionPlan {
  /** Shared budgets that must be handed over or deleted before the account can go. */
  blocked: BlockedBudget[];
  /** Budgets the account is the only member of: deleted, with everything they hold. */
  soloWalletIds: string[];
  /** Budgets that stay; their history is kept and re-labelled as a former member. */
  sharedWalletIds: string[];
}

export function planAccountDeletion(memberships: DeletionMembership[]): DeletionPlan {
  const plan: DeletionPlan = { blocked: [], soloWalletIds: [], sharedWalletIds: [] };
  for (const membership of memberships) {
    const others = membership.memberCount - 1;
    if (others <= 0) {
      if (!plan.soloWalletIds.includes(membership.walletId)) plan.soloWalletIds.push(membership.walletId);
      continue;
    }
    // Leaving as one of several owners is fine; being the only owner is not.
    if (membership.role === 'OWNER' && membership.ownerCount <= 1) {
      if (!plan.blocked.some((budget) => budget.id === membership.walletId)) {
        plan.blocked.push({ id: membership.walletId, name: membership.walletName });
      }
      continue;
    }
    if (!plan.sharedWalletIds.includes(membership.walletId)) {
      plan.sharedWalletIds.push(membership.walletId);
    }
  }
  return plan;
}

/**
 * Name shown for an author or payer. A row whose `user` is null belonged to an account that was
 * deleted, so it renders as the localized former-member label instead of a blank cell.
 */
export function displayMemberName(
  user: { name?: string | null } | null | undefined,
  formerMemberLabel: string
): string {
  const name = user?.name?.trim();
  return name ? name : formerMemberLabel;
}
