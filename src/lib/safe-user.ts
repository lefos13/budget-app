/**
 * The only user fields a JSON response may carry. Enough to show a name and an avatar, never the
 * password hash or the member's private contact details.
 *
 * Every route that used `include: { user: true }` / `paidByUser: true` exposes the whole `User` row
 * (passwordHash included) unless it selects explicitly one of these instead.
 */
export const SAFE_USER_SELECT = { id: true, name: true, avatarUrl: true } as const;

/**
 * A co-member's own details: the Settings screen names the people in the shared budget and shows
 * their email. Still no password hash, and only ever returned to a member of that same wallet.
 */
export const MEMBER_USER_SELECT = { id: true, name: true, avatarUrl: true, email: true } as const;
