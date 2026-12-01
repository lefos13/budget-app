'use client';

import React, { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { InviteJoinScreen } from '@/components/invites/invite-join';

function InviteQueryContent() {
  const searchParams = useSearchParams();
  const code = searchParams.get('code') ?? '';
  return <InviteJoinScreen code={code} joinNextPath={`/invite?code=${encodeURIComponent(code)}&join=1`} />;
}

/**
 * Query-parameter invite route: `/invite?code=<code>` (ADR-0001).
 *
 * Client-rendered so the bundled static export can serve `/invite` without dynamic server
 * params. Both routes render the same screen and validated `next` redirect.
 */
export default function InviteQueryPage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4">
          <div className="w-10 h-10 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <InviteQueryContent />
    </Suspense>
  );
}
