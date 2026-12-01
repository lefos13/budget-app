import type { PrismaClient } from '@prisma/client';

export type CrossWalletFixture = {
  userId: string;
  walletId: string;
  categoryId: string;
  /** Removes the fixture rows, newest relations first. Safe to call once. */
  cleanup: () => Promise<void>;
};

/*
 * A throwaway second wallet, owned by its own user, holding one category.
 *
 * API tests that prove "a category from another wallet is rejected" create this
 * themselves instead of depending on the seed having a second wallet with
 * categories: a freshly seeded database only has categories in the household
 * wallet, so relying on the seed made `pnpm test:api` fail before any test ran.
 * The fixture is removed by the caller's finally block.
 */
export async function createCrossWalletFixture(
  prisma: PrismaClient,
  label: string
): Promise<CrossWalletFixture> {
  const suffix = `${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const user = await prisma.user.create({
    data: {
      name: `Fixture ${label}`,
      email: `fixture-${suffix}@example.com`,
    },
  });

  const wallet = await prisma.wallet.create({
    data: {
      name: `Fixture wallet ${suffix}`,
      currency: 'EUR',
      monthlyBudget: 500,
      color: '#6366f1',
      icon: 'Wallet',
      members: { create: [{ userId: user.id, role: 'OWNER' }] },
    },
  });

  const category = await prisma.category.create({
    data: {
      walletId: wallet.id,
      name: `Fixture category ${suffix}`,
      icon: 'Tag',
      color: '#3b82f6',
      monthlyLimit: 100,
    },
  });

  const cleanup = async () => {
    await prisma.activityLog.deleteMany({ where: { walletId: wallet.id } });
    await prisma.expense.deleteMany({ where: { walletId: wallet.id } });
    await prisma.plannedExpense.deleteMany({ where: { walletId: wallet.id } });
    await prisma.invoiceBill.deleteMany({ where: { walletId: wallet.id } });
    await prisma.category.deleteMany({ where: { walletId: wallet.id } });
    await prisma.savingsTransaction.deleteMany({ where: { walletId: wallet.id } });
    await prisma.savingsBucket.deleteMany({ where: { walletId: wallet.id } });
    await prisma.monthBonus.deleteMany({ where: { walletId: wallet.id } });
    await prisma.walletMember.deleteMany({ where: { walletId: wallet.id } });
    await prisma.wallet.delete({ where: { id: wallet.id } });
    await prisma.user.delete({ where: { id: user.id } });
  };

  return { userId: user.id, walletId: wallet.id, categoryId: category.id, cleanup };
}
