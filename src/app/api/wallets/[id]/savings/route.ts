import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { encodeActivityDetails } from '@/lib/activity-log';
import { getCurrentMonthKey, isValidMonthKey, compareMonthKeys } from '@/lib/month';
import { allocate, computeBucketMonth, round2 } from '@/lib/savings';
import { getOrCreateGeneralBucket, loadSavingsInputs, parseAmount } from '@/lib/savings-server';

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/**
 * Creates a goal directly ("Διακοπές, €1.000, ως Ιούλιο"), without a planned expense.
 * Body: `{ name, targetAmount?, targetMonth?, color?, icon? }`. OWNER/MEMBER; VIEWER is read-only.
 * A target amount with a target month makes a free-standing goal: it never auto-closes and suggests
 * (target − saved) ÷ months left each month.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const user = await getCurrentUser(req);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const membership = await prisma.walletMember.findUnique({
      where: { walletId_userId: { walletId: id, userId: user.id } },
    });
    if (!membership) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    if (membership.role === 'VIEWER') {
      return NextResponse.json({ error: 'Viewers cannot manage savings' }, { status: 403 });
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const { name, color, icon } = body;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 60) {
      return NextResponse.json(
        { error: 'Bucket name must be non-empty and at most 60 characters' },
        { status: 400 }
      );
    }
    if (color !== undefined && color !== null && (typeof color !== 'string' || !HEX_COLOR.test(color))) {
      return NextResponse.json({ error: 'Invalid savings bucket' }, { status: 400 });
    }
    if (icon !== undefined && icon !== null && (typeof icon !== 'string' || !icon.trim() || icon.length > 40)) {
      return NextResponse.json({ error: 'Invalid savings bucket' }, { status: 400 });
    }

    let targetAmount: number | null = null;
    if (body.targetAmount !== undefined && body.targetAmount !== null && body.targetAmount !== '') {
      targetAmount = parseAmount(body.targetAmount);
      if (targetAmount === null) {
        return NextResponse.json({ error: 'Target amount must be a positive finite number' }, { status: 400 });
      }
    }
    let targetMonth: string | null = null;
    if (body.targetMonth !== undefined && body.targetMonth !== null && body.targetMonth !== '') {
      if (!isValidMonthKey(body.targetMonth)) {
        return NextResponse.json({ error: 'Invalid target month' }, { status: 400 });
      }
      if (compareMonthKeys(body.targetMonth, getCurrentMonthKey()) < 0) {
        return NextResponse.json({ error: 'Target month cannot be in the past' }, { status: 400 });
      }
      targetMonth = body.targetMonth;
    }
    if (targetMonth !== null && targetAmount === null) {
      return NextResponse.json({ error: 'A target month needs a target amount' }, { status: 400 });
    }

    const bucket = await prisma.$transaction(async (tx) => {
      const created = await tx.savingsBucket.create({
        data: {
          walletId: id,
          kind: 'GOAL',
          name: name.trim(),
          targetAmount,
          targetMonth,
          ...(typeof color === 'string' ? { color } : {}),
          ...(typeof icon === 'string' ? { icon } : {}),
        },
      });
      await tx.activityLog.create({
        data: {
          walletId: id,
          userId: user.id,
          action: 'SAVINGS_BUCKET_CREATED',
          details: encodeActivityDetails('SAVINGS_BUCKET_CREATED', {
            user: user.name,
            name: created.name,
          }),
        },
      });
      return created;
    });

    return NextResponse.json({ bucket }, { status: 201 });
  } catch (error) {
    console.error('Error creating goal:', error);
    return NextResponse.json({ error: 'Failed to create goal' }, { status: 500 });
  }
}

/**
 * Savings overview for a wallet and month: General pool, active sub-buckets (balance, target, allocation
 * per linked expense, contribution due), and closed buckets.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const user = await getCurrentUser(req);
    if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const membership = await prisma.walletMember.findUnique({
      where: { walletId_userId: { walletId: id, userId: user.id } },
    });
    if (!membership) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const monthParam = new URL(req.url).searchParams.get('month');
    if (monthParam !== null && !isValidMonthKey(monthParam)) {
      return NextResponse.json({ error: 'Invalid month' }, { status: 400 });
    }
    const now = new Date();
    const month = monthParam ?? getCurrentMonthKey(now);

    await getOrCreateGeneralBucket(prisma, id);
    const { buckets, inputs } = await loadSavingsInputs(prisma, id);

    let general = null;
    const active = [];
    for (let i = 0; i < buckets.length; i++) {
      const bucket = buckets[i];
      if (bucket.kind !== 'GENERAL' && bucket.status !== 'ACTIVE') continue; // listed under closedBuckets
      const figures = computeBucketMonth(inputs[i], month, now);
      if (bucket.kind === 'GENERAL') {
        if (!general) {
          general = {
            id: bucket.id,
            name: bucket.name,
            color: bucket.color,
            icon: bucket.icon,
            balance: figures.balanceNow,
            depositedThisMonth: figures.deposited,
            boostThisMonth: figures.boost,
          };
        }
        continue;
      }
      // "Saved so far" per expense is real money (today's balance), even when viewing a future month;
      // only the contribution figures use the simulated start-of-month balance.
      const shownById = new Map(
        allocate(figures.balanceNow, inputs[i].pending, month).map((a) => [a.id, a])
      );
      const scheduleById = new Map(figures.allocations.map((a) => [a.id, a]));
      active.push({
        id: bucket.id,
        name: bucket.name,
        color: bucket.color,
        icon: bucket.icon,
        status: bucket.status,
        createdAt: bucket.createdAt,
        balance: figures.balanceNow,
        target: figures.target,
        targetAmount: bucket.targetAmount,
        targetMonth: bucket.targetMonth,
        isFreeStanding: figures.isFreeStanding,
        monthsLeft: figures.monthsLeft,
        remainingToTarget: figures.remainingToTarget,
        progress: figures.target > 0 ? Math.min(1, round2(figures.balanceNow / figures.target)) : 0,
        contributionDue: figures.contributionDue,
        contributed: figures.contributed,
        savingsDue: figures.savingsDue,
        deposited: figures.deposited,
        nextDueDate: bucket.plannedExpenses[0]?.expectedDate ?? null,
        expenses: bucket.plannedExpenses.map((p) => {
          const alloc = shownById.get(p.id);
          const schedule = scheduleById.get(p.id);
          return {
            id: p.id,
            title: p.title,
            amount: p.amount,
            expectedDate: p.expectedDate,
            categoryId: p.categoryId,
            allocated: alloc?.allocated ?? 0,
            remaining: alloc?.remaining ?? p.amount,
            monthsLeft: schedule?.monthsLeft ?? 0,
            contribution: schedule?.contribution ?? 0,
            trackFromMonth: p.trackFromMonth ?? null,
            isTrackingActive: schedule?.isTrackingActive ?? true,
          };
        }),
      });
    }

    const closedBuckets = await prisma.savingsBucket.findMany({
      where: { walletId: id, kind: 'GOAL', status: 'CLOSED' },
      include: {
        plannedExpenses: { select: { id: true, title: true, amount: true, status: true, expectedDate: true } },
      },
      orderBy: { closedAt: 'desc' },
    });

    return NextResponse.json({
      month,
      general,
      buckets: active,
      closedBuckets: closedBuckets.map((b) => ({
        id: b.id,
        name: b.name,
        color: b.color,
        icon: b.icon,
        closedAt: b.closedAt,
        expenses: b.plannedExpenses,
      })),
      totals: {
        saved: round2((general?.balance ?? 0) + active.reduce((s, b) => s + b.balance, 0)),
        savingsDue: round2(active.reduce((s, b) => s + b.savingsDue, 0)),
        deposited: round2(
          (general?.depositedThisMonth ?? 0) + active.reduce((s, b) => s + b.deposited, 0)
        ),
      },
    });
  } catch (error) {
    console.error('Error fetching savings:', error);
    return NextResponse.json({ error: 'Failed to fetch savings' }, { status: 500 });
  }
}
