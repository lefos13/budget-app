import { NextRequest, NextResponse } from 'next/server';
import {
  attachSession,
  clearSessionCookie,
  createSessionToken,
  hashPassword,
  isMobileClientRequest,
  verifyPassword,
} from '@/lib/auth';
import { getCurrentUser } from '@/lib/session';
import { prisma } from '@/lib/prisma';
import { deleteAccount } from '@/lib/account-deletion-server';

export async function GET(req: NextRequest) {
  try {
    // allowMockFallback = false so unauthenticated requests return null instead of Alex
    const user = await getCurrentUser(req, false);

    if (!user) {
      return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });
    }

    return NextResponse.json({ user });
  } catch (error) {
    console.error('Error in /api/auth/me:', error);
    return NextResponse.json({ error: 'Failed to retrieve session' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await getCurrentUser(req, false);

    if (!user) {
      return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });
    }

    const body = await req.json();
    const { name, avatarUrl, currentPassword, newPassword } = body;

    const updateData: {
      name?: string;
      avatarUrl?: string | null;
      passwordHash?: string;
      passwordChangedAt?: Date;
    } = {};

    // Validate name if provided
    if (name !== undefined) {
      if (typeof name !== 'string' || name.trim().length === 0) {
        return NextResponse.json({ error: 'Name is required' }, { status: 400 });
      }
      if (name.trim().length > 80) {
        return NextResponse.json({ error: 'Name must not exceed 80 characters' }, { status: 400 });
      }
      updateData.name = name.trim();
    }

    // Validate avatarUrl if provided
    if (avatarUrl !== undefined) {
      if (avatarUrl === null || (typeof avatarUrl === 'string' && avatarUrl.trim() === '')) {
        updateData.avatarUrl = null;
      } else if (typeof avatarUrl === 'string') {
        const trimmedUrl = avatarUrl.trim();
        try {
          const parsed = new URL(trimmedUrl);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return NextResponse.json({ error: 'Avatar URL must be a valid http or https URL' }, { status: 400 });
          }
          updateData.avatarUrl = trimmedUrl;
        } catch {
          return NextResponse.json({ error: 'Avatar URL must be a valid URL' }, { status: 400 });
        }
      } else {
        return NextResponse.json({ error: 'Invalid avatar URL' }, { status: 400 });
      }
    }

    // Password change: only if newPassword provided
    if (newPassword !== undefined && newPassword !== '') {
      if (!currentPassword || typeof currentPassword !== 'string' || currentPassword.length === 0) {
        return NextResponse.json({ error: 'Current password is required' }, { status: 400 });
      }

      const dbUser = await prisma.user.findUnique({
        where: { id: user.id },
        select: { id: true, passwordHash: true },
      });

      if (!dbUser || !dbUser.passwordHash) {
        return NextResponse.json({ error: 'User does not have a password set' }, { status: 400 });
      }

      if (!verifyPassword(currentPassword, dbUser.passwordHash)) {
        return NextResponse.json({ error: 'Current password is incorrect' }, { status: 400 });
      }

      // Apply the same register password rule: Password must be at least 6 characters long
      if (typeof newPassword !== 'string' || newPassword.length < 6) {
        return NextResponse.json({ error: 'Password must be at least 6 characters long' }, { status: 400 });
      }

      updateData.passwordHash = hashPassword(newPassword);
      // Every session issued before this moment dies (cookie and Bearer alike).
      updateData.passwordChangedAt = new Date();
    }

    const updatedUser = await prisma.user.update({
      where: { id: user.id },
      data: updateData,
      select: {
        id: true,
        name: true,
        email: true,
        avatarUrl: true,
      },
    });

    // A password change revoked the caller's own session too: hand them a fresh one.
    const rotatedToken = updateData.passwordHash
      ? createSessionToken({ userId: updatedUser.id, email: updatedUser.email })
      : null;
    const includeToken = isMobileClientRequest(req.headers, body.includeToken === true);

    const response = NextResponse.json({
      user: updatedUser,
      ...(rotatedToken && includeToken ? { token: rotatedToken } : {}),
    });
    if (rotatedToken) attachSession(response, rotatedToken, includeToken);
    return response;
  } catch (error) {
    console.error('Error in /api/auth/me PATCH:', error);
    return NextResponse.json({ error: 'Failed to update profile' }, { status: 500 });
  }
}


/**
 * DELETE /api/auth/me — permanent account deletion (ADR-0003, ticket #19).
 * Requires the account password when one is set; 409 while the account solely owns a shared budget.
 */
export async function DELETE(req: NextRequest) {
  try {
    const user = await getCurrentUser(req, false);
    if (!user) {
      return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });
    }

    const body = (await req.json().catch(() => ({}))) as { password?: unknown };
    const password = typeof body.password === 'string' ? body.password : '';

    const dbUser = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, passwordHash: true },
    });
    if (!dbUser) {
      return NextResponse.json({ error: 'Unauthenticated' }, { status: 401 });
    }

    // A password-set account must confirm it; mock/passkey-only accounts have nothing to confirm.
    if (dbUser.passwordHash) {
      if (!password) {
        return NextResponse.json({ error: 'Password confirmation required' }, { status: 400 });
      }
      if (!verifyPassword(password, dbUser.passwordHash)) {
        return NextResponse.json({ error: 'Current password is incorrect' }, { status: 400 });
      }
    }

    const outcome = await deleteAccount(prisma, user.id);
    if (outcome.status === 'blocked') {
      return NextResponse.json(
        {
          error: 'Sole owner of a shared budget with other members',
          blockedBudgets: outcome.blockedBudgets,
        },
        { status: 409 }
      );
    }

    const response = NextResponse.json({ ok: true });
    clearSessionCookie(response);
    return response;
  } catch (error) {
    console.error('Error deleting account:', error);
    return NextResponse.json({ error: 'Failed to delete account' }, { status: 500 });
  }
}
