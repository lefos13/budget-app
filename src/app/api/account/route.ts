/**
 * Alias of `DELETE /api/auth/me` for clients that treat account deletion as its own resource
 * (Play Store data-deletion URL, mobile shell). Same rules, same atomic deletion.
 */
export { DELETE } from '../auth/me/route';
