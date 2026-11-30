import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { loadUpcomingPayments } from '@/lib/payments-server';
import { filterPaymentsByView, isPaymentsView } from '@/lib/upcoming-payments';
import {
  isValidCalendarDateKey,
  monthKeyOfCalendarDate,
  todayCalendarDateKey,
  type CalendarDate,
} from '@/lib/calendar-date';
import { isValidMonthKey, type MonthKey } from '@/lib/month';

/**
 * Every upcoming payment of one shared budget, merged by the upcoming-payments read model.
 * `view` picks one of the Payments filters; the untouched model lists stay out of the response,
 * so the client cannot drift from the summary it renders.
 */
export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const walletId = searchParams.get('walletId');
    if (!walletId) {
      return NextResponse.json({ error: 'walletId is required' }, { status: 400 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: { walletId_userId: { walletId, userId: user.id } },
      include: { wallet: { select: { currency: true } } },
    });
    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // The client owns "today" (the user's calendar date); the server clock is only a fallback.
    const todayParam = searchParams.get('today');
    const today: CalendarDate = isValidCalendarDateKey(todayParam) ? todayParam : todayCalendarDateKey();
    const monthParam = searchParams.get('month');
    const monthKey: MonthKey = monthParam && isValidMonthKey(monthParam) ? monthParam : monthKeyOfCalendarDate(today);
    const viewParam = searchParams.get('view');
    const view = isPaymentsView(viewParam) ? viewParam : 'month';

    const model = await loadUpcomingPayments(prisma, walletId, { monthKey, today });

    return NextResponse.json({
      walletId,
      month: model.monthKey,
      today: model.today,
      view,
      userRole: membership.role,
      canSettle: membership.role !== 'VIEWER',
      currency: membership.wallet.currency,
      items: filterPaymentsByView(model, view),
      summary: model.summary,
    });
  } catch (error) {
    console.error('Error loading upcoming payments:', error);
    return NextResponse.json({ error: 'Failed to load upcoming payments' }, { status: 500 });
  }
}
