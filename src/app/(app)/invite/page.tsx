import { InviteJoinScreen } from '@/components/invites/invite-join';

/**
 * Query-parameter invite route: `/invite?code=<code>` (ADR-0001).
 *
 * The bundled static shell has no dynamic server routes, so Android App Links open the
 * invite here instead of `/invite/<code>`. Both routes render the same screen and the same
 * validated `next` redirect, so targeted invites and auto-join behave identically.
 */
export default async function InviteQueryPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string | string[] }>;
}) {
  const params = await searchParams;
  const raw = params.code;
  const code = (Array.isArray(raw) ? raw[0] : raw) ?? '';
  return <InviteJoinScreen code={code} joinNextPath={`/invite?code=${encodeURIComponent(code)}&join=1`} />;
}
