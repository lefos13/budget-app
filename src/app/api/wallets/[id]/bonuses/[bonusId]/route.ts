import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { encodeActivityDetails } from '@/lib/activity-log';
import { canRemoveMonthAddition } from '@/lib/roles';

/**
 * Removes a bonus from its month's budget. Owner and members; the owner may remove anyone's addition,
 * a member only their own. The bonus must belong to this wallet.
 */
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; bonusId: string }> }
) {
  try {
    const { id, bonusId } = await params;
    const user = await getCurrentUser(req);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const membership = await prisma.walletMember.findUnique({
      where: { walletId_userId: { walletId: id, userId: user.id } },
    });
    if (!membership) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    if (membership.role === 'VIEWER') {
      return NextResponse.json({ error: 'Viewers cannot remove money from the month' }, { status: 403 });
    }

    const bonus = await prisma.monthBonus.findFirst({ where: { id: bonusId, walletId: id } });
    if (!bonus) return NextResponse.json({ error: 'Bonus not found' }, { status: 404 });
    if (!canRemoveMonthAddition(membership.role, bonus.userId, user.id)) {
      return NextResponse.json({ error: 'You can remove only the money you added' }, { status: 403 });
    }

    await prisma.$transaction(async (tx) => {
      await tx.monthBonus.delete({ where: { id: bonus.id } });
      await tx.activityLog.create({
        data: {
          walletId: id,
          userId: user.id,
          action: 'BONUS_REMOVED',
          details: encodeActivityDetails('BONUS_REMOVED', {
            user: user.name,
            amount: bonus.amount.toFixed(2),
            monthKey: bonus.monthKey,
          }),
        },
      });
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error removing month bonus:', error);
    return NextResponse.json({ error: 'Failed to update bonuses' }, { status: 500 });
  }
}
