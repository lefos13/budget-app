import type { PrismaClient } from '@prisma/client';
import { planAccountDeletion, type BlockedBudget } from '@/lib/account-deletion';

export type DeleteAccountOutcome =
  | { status: 'deleted' }
  | { status: 'blocked'; blockedBudgets: BlockedBudget[] };

/**
 * Hard-deletes an account (ADR-0003) in one transaction:
 *  - solo budgets (the account is the only member) are deleted with everything they hold,
 *  - rows in remaining **Shared budgets** survive with `userId = null` («Πρώην μέλος» / "Former member"),
 *  - memberships, passkeys and password-reset tokens cascade with the `User` row.
 *
 * A bill keeps a required creator, so bills the account entered in a surviving budget move to the
 * member who still owns it; the paid-by attribution is nulled by the foreign key.
 */
export async function deleteAccount(
  prisma: PrismaClient,
  userId: string
): Promise<DeleteAccountOutcome> {
  const memberships = await prisma.walletMember.findMany({
    where: { userId },
    select: {
      role: true,
      wallet: {
        select: {
          id: true,
          name: true,
          members: { select: { role: true } },
        },
      },
    },
  });

  const plan = planAccountDeletion(
    memberships.map((membership) => ({
      walletId: membership.wallet.id,
      walletName: membership.wallet.name,
      role: membership.role,
      memberCount: membership.wallet.members.length,
      ownerCount: membership.wallet.members.filter((member) => member.role === 'OWNER').length,
    }))
  );

  if (plan.blocked.length > 0) {
    return { status: 'blocked', blockedBudgets: plan.blocked };
  }

  await prisma.$transaction(async (tx) => {
    if (plan.soloWalletIds.length > 0) {
      // `every` re-checks membership inside the transaction: a budget that gained a member in the
      // meantime is not swept away.
      await tx.wallet.deleteMany({
        where: { id: { in: plan.soloWalletIds }, members: { every: { userId } } },
      });
    }

    for (const walletId of plan.sharedWalletIds) {
      const survivingOwner = await tx.walletMember.findFirst({
        where: { walletId, userId: { not: userId }, role: 'OWNER' },
        select: { userId: true },
      });
      if (!survivingOwner) {
        // planAccountDeletion blocks exactly this case; refusing beats deleting the budget.
        throw new Error('Shared budget without a remaining owner');
      }
      await tx.invoiceBill.updateMany({
        where: { walletId, userId },
        data: { userId: survivingOwner.userId },
      });
    }

    // Cascades memberships, passkeys and reset tokens; nulls the historical references.
    await tx.user.delete({ where: { id: userId } });
  });

  return { status: 'deleted' };
}
