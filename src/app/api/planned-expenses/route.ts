import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { SAFE_USER_SELECT } from '@/lib/safe-user';
import { encodeActivityDetails } from '@/lib/activity-log';
import { isValidMonthKey } from '@/lib/month';
import {
  addDaysToCalendarDateKey,
  calendarDateKeyToUtcDate,
  isCalendarDateInMonth,
  monthCalendarDateBounds,
  parseCalendarDateInput,
} from '@/lib/calendar-date';
import { isValidRfCode, normalizeRfCode } from '@/lib/rf-code';

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const walletId = searchParams.get('walletId');
    const month = searchParams.get('month');

    if (!walletId) {
      return NextResponse.json({ error: 'walletId is required' }, { status: 400 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: {
        walletId_userId: {
          walletId,
          userId: user.id,
        },
      },
    });

    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const where: Prisma.PlannedExpenseWhereInput = { walletId };
    let monthFilter: string | null = null;

    if (month !== null) {
      if (!isValidMonthKey(month)) {
        return NextResponse.json({ error: 'Invalid month' }, { status: 400 });
      }
      // One day either side, then filter by calendar date (legacy local-midnight rows included).
      const { start, end } = monthCalendarDateBounds(month);
      where.expectedDate = {
        gte: new Date(calendarDateKeyToUtcDate(start)!.getTime() - 86_400_000),
        lte: new Date(calendarDateKeyToUtcDate(addDaysToCalendarDateKey(end, 1))!.getTime() + 86_400_000),
      };
      monthFilter = month;
    }

    const plannedInWindow = await prisma.plannedExpense.findMany({
      where,
      include: {
        category: true,
        user: { select: SAFE_USER_SELECT },
        savingsBucket: { select: { id: true, name: true, color: true, status: true } },
      },
      orderBy: { expectedDate: 'asc' },
    });
    const plannedExpenses = monthFilter
      ? plannedInWindow.filter((entry) => isCalendarDateInMonth(entry.expectedDate, monthFilter!))
      : plannedInWindow;

    return NextResponse.json({ plannedExpenses });
  } catch (error) {
    console.error('Error fetching planned expenses:', error);
    return NextResponse.json({ error: 'Failed to fetch planned expenses' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const { walletId, title, amount, expectedDate, categoryId, notes, trackFromMonth, rfCode } = body;

    if (!walletId || typeof walletId !== 'string') {
      return NextResponse.json({ error: 'walletId is required' }, { status: 400 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: {
        walletId_userId: {
          walletId,
          userId: user.id,
        },
      },
    });

    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    if (membership.role === 'VIEWER') {
      return NextResponse.json({ error: 'Viewers cannot create planned expenses' }, { status: 403 });
    }

    // Validate title: non-empty trimmed <= 120
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) {
      return NextResponse.json(
        { error: 'Title must be non-empty and at most 120 characters' },
        { status: 400 }
      );
    }
    const trimmedTitle = title.trim();

    // Validate amount: finite > 0
    let numAmount: number;
    if (typeof amount === 'number') {
      numAmount = amount;
    } else if (typeof amount === 'string' && amount.trim() !== '') {
      numAmount = Number(amount);
    } else {
      return NextResponse.json(
        { error: 'Amount must be a positive finite number' },
        { status: 400 }
      );
    }

    if (isNaN(numAmount) || !isFinite(numAmount) || numAmount <= 0) {
      return NextResponse.json(
        { error: 'Amount must be a positive finite number' },
        { status: 400 }
      );
    }

    // Validate expectedDate: valid date
    if (
      expectedDate === undefined ||
      expectedDate === null ||
      (typeof expectedDate !== 'string' && !(expectedDate instanceof Date))
    ) {
      return NextResponse.json({ error: 'Invalid expected date' }, { status: 400 });
    }

    const parsedExpectedDate = parseCalendarDateInput(
      expectedDate instanceof Date ? expectedDate.toISOString() : expectedDate
    );
    if (!parsedExpectedDate) {
      return NextResponse.json({ error: 'Invalid expected date' }, { status: 400 });
    }

    // Validate categoryId: null/'' or category of that wallet
    let finalCategoryId: string | null = null;
    if (categoryId !== undefined && categoryId !== null && categoryId !== '') {
      if (typeof categoryId !== 'string') {
        return NextResponse.json({ error: 'Invalid category' }, { status: 400 });
      }
      const category = await prisma.category.findUnique({
        where: { id: categoryId },
      });
      if (!category || category.walletId !== walletId) {
        return NextResponse.json(
          { error: 'Invalid category for this wallet' },
          { status: 400 }
        );
      }
      finalCategoryId = categoryId;
    }

    // Validate notes: trimmed or null
    let finalNotes: string | null = null;
    if (notes !== undefined && notes !== null && notes !== '') {
      if (typeof notes !== 'string') {
        return NextResponse.json({ error: 'Invalid notes' }, { status: 400 });
      }
      finalNotes = notes.trim() || null;
    }

    // Validate trackFromMonth: valid MonthKey or null
    let finalTrackFromMonth: string | null = null;
    if (trackFromMonth !== undefined && trackFromMonth !== null && trackFromMonth !== '') {
      if (typeof trackFromMonth !== 'string' || !isValidMonthKey(trackFromMonth)) {
        return NextResponse.json({ error: 'Invalid trackFromMonth' }, { status: 400 });
      }
      finalTrackFromMonth = trackFromMonth;
    }

    // Validate rfCode: optional, but a present code must be a valid ISO 11649 reference.
    let finalRfCode: string | null = null;
    if (rfCode !== undefined && rfCode !== null && rfCode !== '') {
      if (typeof rfCode !== 'string' || !isValidRfCode(rfCode)) {
        return NextResponse.json({ error: 'Invalid RF code' }, { status: 400 });
      }
      finalRfCode = normalizeRfCode(rfCode);
    }

    const plannedExpense = await prisma.plannedExpense.create({
      data: {
        walletId,
        userId: user.id,
        categoryId: finalCategoryId,
        title: trimmedTitle,
        amount: numAmount,
        expectedDate: parsedExpectedDate,
        trackFromMonth: finalTrackFromMonth,
        notes: finalNotes,
        rfCode: finalRfCode,
        status: 'PENDING',
      },
      include: {
        category: true,
        savingsBucket: { select: { id: true, name: true, color: true, status: true } },
      },
    });

    await prisma.activityLog.create({
      data: {
        walletId,
        userId: user.id,
        action: 'PLANNED_EXPENSE_ADDED',
        details: encodeActivityDetails('PLANNED_EXPENSE_ADDED', {
          user: user.name,
          title: plannedExpense.title,
          amount: plannedExpense.amount.toFixed(2),
        }),
      },
    });

    return NextResponse.json({ plannedExpense }, { status: 201 });
  } catch (error) {
    console.error('Error creating planned expense:', error);
    return NextResponse.json({ error: 'Failed to create planned expense' }, { status: 500 });
  }
}
