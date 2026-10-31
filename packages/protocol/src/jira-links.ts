import { JIRA_LINKS } from './config-jira.js';

/** IDX-726 / IDX-627: pure helpers shared by the host and the window. No I/O. */

/** `https://team.atlassian.net/anything?x` -> `https://team.atlassian.net`; null when it is not an https address (plain http only for a loopback test server). */
export function normalizeJiraSite(input: string): string | null {
  const raw = input.trim();
  if (raw === '' || raw.length > JIRA_LINKS.maxSiteChars) return null;
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  const loopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
  if (u.protocol !== 'https:' && !(loopback && u.protocol === 'http:')) return null;
  if (u.username !== '' || u.password !== '' || u.hostname === '') return null;
  return u.origin;
}

export const isTicketKey = (s: string): boolean => JIRA_LINKS.keyPattern.test(s);

/** The browser address of an issue. */
export const jiraBrowseUrl = (site: string, key: string): string => `${site}/browse/${key}`;

interface AdfNode { type?: string; text?: string; content?: AdfNode[]; attrs?: Record<string, unknown> }

/** Atlassian Document Format (Jira REST v3 descriptions) as plain text. Unknown nodes keep their text; nothing throws. */
export function adfToText(doc: unknown): string {
  const out: string[] = [];
  const kids = (n: AdfNode): AdfNode[] => (Array.isArray(n.content) ? n.content : []);
  const inline = (n: AdfNode): string => {
    if (typeof n.text === 'string') return n.text;
    if (n.type === 'hardBreak') return '\n';
    if (n.type === 'mention') return String(n.attrs?.text ?? '@someone');
    if (n.type === 'inlineCard') return String(n.attrs?.url ?? '');
    if (n.type === 'emoji') return String(n.attrs?.text ?? n.attrs?.shortName ?? '');
    return kids(n).map(inline).join('');
  };
  const block = (n: AdfNode, prefix: string): void => {
    switch (n.type) {
      case 'bulletList': for (const li of kids(n)) block(li, `${prefix}- `); return;
      case 'orderedList': kids(n).forEach((li, i) => block(li, `${prefix}${i + 1}. `)); return;
      case 'listItem': {
        const [first, ...rest] = kids(n);
        if (first) out.push(prefix + (first.type === 'paragraph' ? inline(first) : inline(first)));
        for (const r of rest) block(r, '  ');
        return;
      }
      case 'heading': out.push(inline(n)); return;
      case 'codeBlock': out.push(inline(n)); return;
      case 'rule': return;
      case 'paragraph': out.push(prefix + inline(n)); return;
      default:
        if (kids(n).some((k) => k.type === 'paragraph' || k.type === 'bulletList' || k.type === 'orderedList' || k.type === 'listItem' || k.type === 'heading' || k.type === 'codeBlock' || k.type === 'tableRow' || k.type === 'tableCell' || k.type === 'tableHeader')) for (const k of kids(n)) block(k, prefix);
        else if (inline(n) !== '') out.push(prefix + inline(n));
    }
  };
  if (doc === null || typeof doc !== 'object') return typeof doc === 'string' ? doc : '';
  block(doc as AdfNode, '');
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The text put in the New chat box for a ticket. Title first, then the description; both cut to the caps. */
export function ticketDraftText(key: string, summary: string, description: string): string {
  const title = summary.trim().slice(0, JIRA_LINKS.maxSummaryChars);
  let body = description.trim();
  if (body === '') body = JIRA_LINKS.copy.noDescription;
  else if (body.length > JIRA_LINKS.maxDescriptionChars) body = `${body.slice(0, JIRA_LINKS.maxDescriptionChars).trimEnd()}\n${JIRA_LINKS.copy.descriptionCut}`;
  return `${key}: ${title}\n\n${body}\n`;
}

export type PrChecks = 'passing' | 'failing' | 'pending' | 'none';

/**
 * One state from `gh pr view --json statusCheckRollup`: check runs carry `status` + `conclusion`, commit statuses carry `state`.
 * Any failure wins, then anything still running, then passing; no checks at all is `none`. Unknown shapes count as pending, never as passing.
 */
export function checksOf(rollup: unknown): PrChecks {
  if (!Array.isArray(rollup) || rollup.length === 0) return 'none';
  let pending = false;
  for (const raw of rollup) {
    const c = (raw ?? {}) as Record<string, unknown>;
    const status = typeof c.status === 'string' ? c.status.toUpperCase() : null;
    const conclusion = typeof c.conclusion === 'string' ? c.conclusion.toUpperCase() : '';
    const state = typeof c.state === 'string' ? c.state.toUpperCase() : null;
    if (state !== null) {
      if (state === 'FAILURE' || state === 'ERROR') return 'failing';
      if (state !== 'SUCCESS') pending = true;
      continue;
    }
    if (status !== null && status !== 'COMPLETED') { pending = true; continue; }
    if (['FAILURE', 'TIMED_OUT', 'CANCELLED', 'STARTUP_FAILURE', 'ACTION_REQUIRED'].includes(conclusion)) return 'failing';
    if (!['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(conclusion)) pending = true;
  }
  return pending ? 'pending' : 'passing';
}
