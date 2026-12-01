import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getCurrentUser } from '@/lib/session';
import { encodeActivityDetails } from '@/lib/activity-log';
import { SAFE_USER_SELECT } from '@/lib/safe-user';
import {
  displayInvoiceStatus,
  isValidCalendarDateKey,
  isCalendarDateOverdue,
  parseCalendarDateInput,
  toCalendarDateKey,
  todayCalendarDateKey,
  type CalendarDate,
} from '@/lib/calendar-date';
import { isValidRfCode, normalizeRfCode } from '@/lib/rf-code';

function resolveToday(req: NextRequest): CalendarDate {
  const param = new URL(req.url).searchParams.get('today');
  return isValidCalendarDateKey(param) ? param : todayCalendarDateKey();
}

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const walletId = searchParams.get('walletId');
    const status = searchParams.get('status');
    const type = searchParams.get('type');

    if (!walletId) {
      return NextResponse.json({ error: 'walletId is required' }, { status: 400 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: { walletId_userId: { walletId, userId: user.id } },
    });
    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const where: Prisma.InvoiceBillWhereInput = { walletId };
    if (type && type !== 'ALL') {
      (where as Record<string, unknown>).type = type.toUpperCase();
    }

    const invoices = await prisma.invoiceBill.findMany({
      where,
      include: {
        category: true,
        paidByUser: { select: SAFE_USER_SELECT },
      },
      orderBy: { dueDate: 'asc' },
    });

    // Stored status is returned as-is; `overdue` is the one date rule. Filtering by OVERDUE/PENDING
    // uses that same rule so a bill due today can never be returned as overdue.
    const today = resolveToday(req);
    const rows = invoices.map((inv) => ({
      ...inv,
      overdue: isCalendarDateOverdue(inv.dueDate, today, inv.status === 'PAID'),
    }));

    const filtered =
      status && status !== 'ALL'
        ? rows.filter((inv) => displayInvoiceStatus(inv, today) === status.toUpperCase())
        : rows;

    return NextResponse.json({ invoices: filtered, today });
  } catch (error) {
    console.error('Error fetching invoices:', error);
    return NextResponse.json({ error: 'Failed to fetch invoices' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const body = await req.json();

    const {
      walletId,
      title,
      amount,
      dueDate,
      type = 'BILL',
      categoryId,
      invoiceNumber,
      notes,
      rfCode,
      isRecurring = false,
      recurrenceInterval = 'NONE',
      reminderDaysBefore = 3,
    } = body;

    if (!walletId || !title || amount === undefined || !dueDate) {
      return NextResponse.json({ error: 'Missing required bill fields' }, { status: 400 });
    }

    // The RF code is optional, but a code that is present must be a valid 25-character ISO 11649 reference.
    let finalRfCode: string | null = null;
    if (rfCode !== undefined && rfCode !== null && rfCode !== '') {
      if (typeof rfCode !== 'string' || !isValidRfCode(rfCode)) {
        return NextResponse.json({ error: 'Invalid RF code' }, { status: 400 });
      }
      finalRfCode = normalizeRfCode(rfCode);
    }

    const membership = await prisma.walletMember.findUnique({
      where: { walletId_userId: { walletId, userId: user.id } },
    });
    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (membership.role === 'VIEWER') {
      return NextResponse.json({ error: 'Viewers cannot edit bills' }, { status: 403 });
    }

    const normalizedType = type && type.toUpperCase() === 'SUBSCRIPTION' ? 'SUBSCRIPTION' : 'BILL';
    const due = parseCalendarDateInput(dueDate);
    if (!due) {
      return NextResponse.json({ error: 'Invalid due date' }, { status: 400 });
    }
    const initialStatus = displayInvoiceStatus({ dueDate: due, status: 'PENDING' }, todayCalendarDateKey());

    const invoice = await prisma.invoiceBill.create({
      data: {
        walletId,
        userId: user.id,
        categoryId: categoryId || null,
        title: title.trim(),
        amount: parseFloat(amount),
        type: normalizedType,
        dueDate: due,
        status: initialStatus,
        isRecurring: normalizedType === 'SUBSCRIPTION' ? true : !!isRecurring,
        recurrenceInterval: isRecurring || normalizedType === 'SUBSCRIPTION' ? (recurrenceInterval === 'NONE' && normalizedType === 'SUBSCRIPTION' ? 'MONTHLY' : recurrenceInterval) : 'NONE',
        reminderDaysBefore: parseInt(reminderDaysBefore) || 3,
        invoiceNumber: invoiceNumber ? invoiceNumber.trim() : null,
        notes: notes ? notes.trim() : null,
        rfCode: finalRfCode,
      },
      include: {
        category: true,
      },
    });

    await prisma.activityLog.create({
      data: {
        walletId,
        userId: user.id,
        action: normalizedType === 'SUBSCRIPTION' ? 'SUBSCRIPTION_ADDED' : 'BILL_ADDED',
        details: encodeActivityDetails(
          normalizedType === 'SUBSCRIPTION' ? 'SUBSCRIPTION_ADDED' : 'BILL_ADDED',
          {
            user: user.name,
            title: invoice.title,
            amount: invoice.amount.toFixed(2),
            dueDate: toCalendarDateKey(invoice.dueDate),
          }
        ),
      },
    });

    return NextResponse.json({ invoice }, { status: 201 });
  } catch (error) {
    console.error('Error creating invoice:', error);
    return NextResponse.json({ error: 'Failed to create invoice' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await getCurrentUser(req);
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ error: 'Invoice id is required' }, { status: 400 });
    }

    const invoice = await prisma.invoiceBill.findUnique({ where: { id } });
    if (!invoice) {
      return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
    }

    const membership = await prisma.walletMember.findUnique({
      where: { walletId_userId: { walletId: invoice.walletId, userId: user.id } },
    });
    if (!membership) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (membership.role === 'VIEWER') {
      return NextResponse.json({ error: 'Viewers cannot edit bills' }, { status: 403 });
    }

    await prisma.invoiceBill.delete({
      where: { id },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting invoice:', error);
    return NextResponse.json({ error: 'Failed to delete invoice' }, { status: 500 });
  }
}
