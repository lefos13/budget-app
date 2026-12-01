import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { round2 } from '@/lib/savings';
import { encodeActivityDetails } from '@/lib/activity-log';
import { getBucketBalance, loadBucketForWrite, parseAmount, SavingsRequestError } from '@/lib/savings-server';

/**
 * Manual add / remove: money coming from or going to outside the app.
 * Body: `{ direction: 'IN' | 'OUT', amount, note? }`. Budget-neutral: touches no other bucket, no
 * monthly budget and no Expense. `IN` may target General or an active goal (outside money saved into
 * a bucket); `OUT` stays General-only, so money never leaves a goal by a manual adjustment.
 * Removal can't take General below €0.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ bucketId: string }> }) {
  try {
    const { bucketId } = await params;
    const ctx = await loadBucketForWrite(req, bucketId);
    if ('error' in ctx) return ctx.error;
    const { user, bucket } = ctx;

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const { direction, note } = body;
    if (direction !== 'IN' && direction !== 'OUT') {
      return NextResponse.json({ error: 'Direction must be IN or OUT' }, { status: 400 });
    }
    if (direction === 'OUT' && bucket.kind !== 'GENERAL') {
      return NextResponse.json({ error: 'Only General savings can be removed manually' }, { status: 400 });
    }
    if (bucket.kind !== 'GENERAL' && bucket.status !== 'ACTIVE') {
      return NextResponse.json({ error: 'This savings bucket is closed' }, { status: 409 });
    }
    const amount = parseAmount(body.amount);
    if (amount === null) {
      return NextResponse.json({ error: 'Amount must be a positive finite number' }, { status: 400 });
    }
    if (note !== undefined && note !== null && (typeof note !== 'string' || note.trim().length > 200)) {
      return NextResponse.json({ error: 'Note must be at most 200 characters' }, { status: 400 });
    }
    const trimmedNote = typeof note === 'string' && note.trim() ? note.trim() : null;

    const transaction = await prisma.$transaction(async (tx) => {
      if (direction === 'OUT') {
        const balance = await getBucketBalance(tx, bucket.id);
        if (round2(balance - amount) < 0) {
          throw new SavingsRequestError('Not enough money in General savings', 400);
        }
      }
      const created = await tx.savingsTransaction.create({
        data: {
          walletId: bucket.walletId,
          bucketId: bucket.id,
          userId: user.id,
          type: direction === 'IN' ? 'ADJUSTMENT_IN' : 'ADJUSTMENT_OUT',
          amount: direction === 'IN' ? amount : -amount,
          date: new Date(),
          note: trimmedNote,
        },
      });
      await tx.activityLog.create({
        data: {
          walletId: bucket.walletId,
          userId: user.id,
          action: bucket.kind === 'GENERAL' ? 'SAVINGS_GENERAL_ADJUSTED' : 'SAVINGS_BUCKET_ADJUSTED',
          details:
            bucket.kind === 'GENERAL'
              ? direction === 'IN'
                ? trimmedNote
                  ? encodeActivityDetails('SAVINGS_ADJUST_GENERAL_IN_NOTE', {
                      user: user.name,
                      amount: amount.toFixed(2),
                      note: trimmedNote,
                    })
                  : encodeActivityDetails('SAVINGS_ADJUST_GENERAL_IN', {
                      user: user.name,
                      amount: amount.toFixed(2),
                    })
                : trimmedNote
                ? encodeActivityDetails('SAVINGS_ADJUST_GENERAL_OUT_NOTE', {
                    user: user.name,
                    amount: amount.toFixed(2),
                    note: trimmedNote,
                  })
                : encodeActivityDetails('SAVINGS_ADJUST_GENERAL_OUT', {
                    user: user.name,
                    amount: amount.toFixed(2),
                  })
              : trimmedNote
              ? encodeActivityDetails('SAVINGS_ADJUST_GOAL_IN_NOTE', {
                  user: user.name,
                  amount: amount.toFixed(2),
                  name: bucket.name,
                  note: trimmedNote,
                })
              : encodeActivityDetails('SAVINGS_ADJUST_GOAL_IN', {
                  user: user.name,
                  amount: amount.toFixed(2),
                  name: bucket.name,
                }),
        },
      });
      return created;
    });

    return NextResponse.json({ transaction }, { status: 201 });
  } catch (error) {
    if (error instanceof SavingsRequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error('Error adjusting savings:', error);
    return NextResponse.json({ error: 'Failed to update savings' }, { status: 500 });
  }
}
