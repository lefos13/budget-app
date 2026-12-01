import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import {
  closeBucket,
  loadBucketForWrite,
  parseDisposition,
  savingsErrorResponse,
} from '@/lib/savings-server';

/**
 * Closes a goal on purpose. Body: `{ disposition? }` — a balance left in the goal needs a destination
 * (`{ type: 'GENERAL' }` or `{ type: 'BUCKET', targetBucketId }`), else 409 with the leftover amount.
 * A goal that still saves for a pending payment cannot be closed (409).
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ bucketId: string }> }) {
  try {
    const { bucketId } = await params;
    const ctx = await loadBucketForWrite(req, bucketId);
    if ('error' in ctx) return ctx.error;
    const { user, bucket } = ctx;

    if (bucket.kind === 'GENERAL') {
      return NextResponse.json({ error: 'General savings cannot be closed' }, { status: 400 });
    }
    if (bucket.status !== 'ACTIVE') {
      return NextResponse.json({ error: 'This goal is already closed' }, { status: 409 });
    }

    let body: Record<string, unknown> = {};
    try {
      const text = await req.text();
      if (text.trim()) {
        const parsed = JSON.parse(text);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
        }
        body = parsed;
      }
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const disposition = parseDisposition(body.disposition);
    if (disposition === null) return NextResponse.json({ error: 'Invalid disposition' }, { status: 400 });

    const result = await prisma.$transaction((tx) => closeBucket(tx, bucket, user, disposition));
    return NextResponse.json(result);
  } catch (error) {
    const mapped = savingsErrorResponse(error);
    if (mapped) return NextResponse.json(mapped.body, { status: mapped.status });
    console.error('Error closing goal:', error);
    return NextResponse.json({ error: 'Failed to close goal' }, { status: 500 });
  }
}
