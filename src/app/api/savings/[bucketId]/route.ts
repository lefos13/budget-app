import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { compareMonthKeys, getCurrentMonthKey, isValidMonthKey } from '@/lib/month';
import { encodeActivityDetails } from '@/lib/activity-log';
import {
  closeBucketIfEmpty,
  parseAmount,
  parseDisposition,
  savingsErrorResponse,
  loadBucketForWrite,
} from '@/lib/savings-server';

/**
 * Edits a sub-bucket. Body may carry any of `{ name, targetAmount, targetMonth }` (at least one).
 * `name` renames (active or closed). The target fields make a goal free-standing: `targetAmount` is a
 * positive amount or null, `targetMonth` is 'YYYY-MM' or null and cannot be in the past.
 * General keeps its fixed, translated label and never has a target.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ bucketId: string }> }) {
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

    if (bucket.kind === 'GENERAL') {
      return NextResponse.json({ error: 'General savings cannot be renamed' }, { status: 400 });
    }

    const hasName = body.name !== undefined;
    const hasTargetAmount = body.targetAmount !== undefined;
    const hasTargetMonth = body.targetMonth !== undefined;
    if (!hasName && !hasTargetAmount && !hasTargetMonth) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
    }

    const data: { name?: string; targetAmount?: number | null; targetMonth?: string | null } = {};

    if (hasName) {
      const { name } = body;
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 60) {
        return NextResponse.json(
          { error: 'Bucket name must be non-empty and at most 60 characters' },
          { status: 400 }
        );
      }
      data.name = name.trim();
    }

    if (hasTargetAmount || hasTargetMonth) {
      if (bucket.status !== 'ACTIVE') {
        return NextResponse.json({ error: 'A closed goal cannot be edited' }, { status: 409 });
      }
      const clearingAmount = hasTargetAmount && (body.targetAmount === null || body.targetAmount === '');
      if (hasTargetAmount) {
        if (clearingAmount) {
          data.targetAmount = null;
        } else {
          const amount = parseAmount(body.targetAmount);
          if (amount === null) {
            return NextResponse.json({ error: 'Target amount must be a positive finite number' }, { status: 400 });
          }
          data.targetAmount = amount;
        }
      }
      const finalAmount = data.targetAmount !== undefined ? data.targetAmount : bucket.targetAmount;
      if (hasTargetMonth && !clearingAmount) {
        if (body.targetMonth === null || body.targetMonth === '') {
          data.targetMonth = null;
        } else if (!isValidMonthKey(body.targetMonth)) {
          return NextResponse.json({ error: 'Invalid target month' }, { status: 400 });
        } else if (compareMonthKeys(body.targetMonth, getCurrentMonthKey()) < 0) {
          return NextResponse.json({ error: 'Target month cannot be in the past' }, { status: 400 });
        } else if (finalAmount === null) {
          return NextResponse.json({ error: 'A target month needs a target amount' }, { status: 400 });
        } else {
          data.targetMonth = body.targetMonth;
        }
      }
      // A month without an amount has no meaning; clearing the amount clears the deadline too.
      if (finalAmount === null) data.targetMonth = null;
    }

    if (data.name === bucket.name) delete data.name;
    if (Object.keys(data).length === 0) return NextResponse.json({ bucket });

    const disposition = parseDisposition(body.disposition);
    if (disposition === null) return NextResponse.json({ error: 'Invalid disposition' }, { status: 400 });

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.savingsBucket.update({ where: { id: bucket.id }, data });
      await tx.activityLog.create({
        data: {
          walletId: bucket.walletId,
          userId: user.id,
          action: data.name ? 'SAVINGS_BUCKET_RENAMED' : 'SAVINGS_GOAL_UPDATED',
          details: data.name
            ? encodeActivityDetails('SAVINGS_BUCKET_RENAMED', {
                user: user.name,
                oldName: bucket.name,
                newName: data.name,
              })
            : encodeActivityDetails('SAVINGS_GOAL_UPDATED', {
                user: user.name,
                name: bucket.name,
              }),
        },
      });
      // Removing a goal's target turns it back into a linked bucket: with no pending payment it must close.
      const lifecycle = await closeBucketIfEmpty(tx, bucket.id, user, disposition);
      const current = lifecycle.closed ? await tx.savingsBucket.findUnique({ where: { id: bucket.id } }) : result;
      return { bucket: current, bucketClosed: lifecycle.closed };
    });

    return NextResponse.json(updated);
  } catch (error) {
    const mapped = savingsErrorResponse(error);
    if (mapped) return NextResponse.json(mapped.body, { status: mapped.status });
    console.error('Error updating savings bucket:', error);
    return NextResponse.json({ error: 'Failed to update savings' }, { status: 500 });
  }
}
