import type { Dictionary } from './i18n/dictionaries/en';
import { interpolate } from './i18n/translator';

export type ActivityDetailKey = keyof Dictionary['activityDetails'];

export interface EncodedActivityDetails {
  key: string;
  params?: Record<string, string | number>;
}

/**
 * Encodes an activity log detail entry as a key + parameter payload so it can
 * be rendered in whichever language the reader selects.
 */
export function encodeActivityDetails(
  key: ActivityDetailKey,
  params?: Record<string, string | number>
): string {
  if (!params || Object.keys(params).length === 0) {
    return JSON.stringify({ key });
  }
  return JSON.stringify({ key, params });
}

/*
 * New entries are JSON with { key, params }; old English entries are plain text
 * and pass through unchanged. Role parameters are translated on read via dict.roles, and an outside
 * author carried by an import (`params.by`) is appended in the reader's language.
 */
export function renderActivityDetails(details: string, dict: Dictionary): string {
  if (!details || !details.startsWith('{')) return details;
  try {
    const parsed = JSON.parse(details) as Partial<EncodedActivityDetails>;
    if (!parsed || typeof parsed.key !== 'string') return details;
    const templates = dict.activityDetails as Record<string, string>;
    const template = templates[parsed.key];
    if (typeof template !== 'string') return details;

    const rawParams = parsed.params && typeof parsed.params === 'object' ? parsed.params : {};
    const resolved: Record<string, string | number> = { ...rawParams };
    if (typeof resolved.role === 'string') {
      const roles = dict.roles as Record<string, string>;
      if (roles[resolved.role]) {
        resolved.role = roles[resolved.role];
      }
    }
    const rendered = interpolate(template, resolved);
    // An imported entry written by someone who is not a member: "(by Name)" / "(από Name)".
    const by = typeof resolved.by === 'string' ? resolved.by.trim() : '';
    if (!by) return rendered;
    return `${rendered} (${interpolate(templates.byAuthor ?? 'by {by}', { by })})`;
  } catch {
    return details;
  }
}
