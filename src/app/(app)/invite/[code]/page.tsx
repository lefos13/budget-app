import { InviteJoinScreen } from '@/components/invites/invite-join';

/**
 * Dynamic invite route: `/invite/<code>`.
 * `useParams` is passed down by the shared screen through the code prop.
 */
export default async function InviteCodePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <InviteJoinScreen code={code} joinNextPath={`/invite/${encodeURIComponent(code)}?join=1`} />;
}
