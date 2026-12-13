import { SMART_LINKS } from '#config';
import { webUrl } from './classify';

/*
 * What a web link in an answer points at, so it can be shown as a short, readable link with the right mark instead of a raw address:
 * a GitHub pull request, issue, commit, branch or file; a Jira issue; any other page as "site › page". Pure: no network, nothing fetched.
 * Opening is unchanged (openLink.ts decides where every link goes, with its sign-in rules).
 */

export type SmartLinkKind = 'pr' | 'issue' | 'commit' | 'branch' | 'code' | 'repo' | 'ticket' | 'web';

export interface SmartLink {
  kind: SmartLinkKind;
  /** The short words shown in place of the address ("repo#N", "KEY-N", "developer.mozilla.org › Aspect ratio"). */
  label: string;
  /** The words a hover says ("Pull request 1162 in emberyard/idx"). */
  title: string;
}

const MAX_PAGE = SMART_LINKS.pageMaxChars;
const GITHUB = new Set(['github.com', 'www.github.com']);
/** A Jira issue key: two or more capitals or digits starting with a letter, a dash, a number. */
const JIRA_KEY = /^[A-Z][A-Z0-9]{1,9}-\d{1,7}$/;

const decode = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

/** "Box_alignment_in_grid_layout" -> "Box alignment in grid layout"; "aspect-ratio" -> "Aspect ratio"; drops a file extension. */
export function readablePage(segment: string): string {
  const words = decode(segment).replace(/\.(html?|php|aspx?)$/i, '').replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!words) return '';
  const nice = words[0]!.toUpperCase() + words.slice(1);
  return nice.length > MAX_PAGE ? `${nice.slice(0, MAX_PAGE - 1).trimEnd()}…` : nice;
}

/** GitHub "#L10-L20" / "#L10" -> "L10–20" / "L10". */
function lineRange(hash: string): string | null {
  const m = /^#L(\d+)(?:-L(\d+))?$/.exec(hash);
  if (!m) return null;
  return m[2] && m[2] !== m[1] ? `L${m[1]}–${m[2]}` : `L${m[1]}`;
}

/** IDX-1715: a git commit id, SHA-1 (40 hex) or SHA-256 (64 hex, the Git 3.0 default) or an abbreviation of either (7 or more). */
const COMMIT_ID = /^[0-9a-f]{7,64}$/i;

function github(u: URL): SmartLink | null {
  const [owner, repo, kind, ...rest] = u.pathname.split('/').filter(Boolean).map(decode);
  if (!owner || !repo) return null;
  const full = `${owner}/${repo}`;
  if (!kind) return { kind: 'repo', label: full, title: `Repository ${full} on GitHub` };
  const id = rest[0];
  if ((kind === 'pull' || kind === 'issues') && id && /^\d+$/.test(id)) {
    const pr = kind === 'pull';
    return { kind: pr ? 'pr' : 'issue', label: `${repo}#${id}`, title: `${pr ? 'Pull request' : 'Issue'} ${id} in ${full}` };
  }
  if (kind === 'commit' && id && COMMIT_ID.test(id)) return { kind: 'commit', label: `${repo}@${id.slice(0, SMART_LINKS.shortShaChars)}`, title: `Commit ${id.slice(0, SMART_LINKS.titleShaChars)} in ${full}` };
  if (kind === 'tree' && rest.length > 0) {
    const branch = rest.join('/');
    return { kind: 'branch', label: `${repo}:${branch}`, title: `Branch ${branch} in ${full}` };
  }
  if (kind === 'blob' && rest.length > 1) {
    const file = rest.at(-1)!;
    const lines = lineRange(u.hash);
    return { kind: 'code', label: lines ? `${file} · ${lines}` : file, title: `${rest.slice(1).join('/')} in ${full} (${rest[0]})` };
  }
  return null;
}

function jira(u: URL): SmartLink | null {
  if (!/\.atlassian\.net$/i.test(u.hostname)) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  const browse = parts[0] === 'browse' ? parts[1] : undefined;
  const key = browse ?? u.searchParams.get('selectedIssue') ?? undefined;
  if (!key || !JIRA_KEY.test(key)) return null;
  return { kind: 'ticket', label: key, title: `Jira issue ${key} on ${u.hostname}` };
}

/** The short form of a web address, or null when the text is not a web address. */
export function smartLink(raw: string): SmartLink | null {
  const u = webUrl(raw);
  if (!u) return null;
  const host = u.hostname.toLowerCase();
  const special = GITHUB.has(host) ? github(u) : jira(u);
  if (special) return special;
  const site = host.replace(/^www\./, '');
  const segs = u.pathname.split('/').filter(Boolean);
  // The most telling part of the address: the page named by its fragment, else its last path segment (skipping "index.html").
  const last = [...segs].reverse().find((s) => !/^index\.(html?|php)$/i.test(s));
  const frag = u.hash.length > 1 && /[a-z]/i.test(u.hash) && !u.hash.includes('=') ? readablePage(u.hash.slice(1)) : '';
  const page = last ? readablePage(last) : '';
  const label = page ? `${site} › ${page}` : site;
  return { kind: 'web', label, title: frag && page ? `${page} › ${frag}` : page || site };
}

/** True when a link's visible words are its own address (a bare URL, an autolink): those are the ones shown short. */
export function isRawAddress(text: string, url: string): boolean {
  const t = text.trim();
  if (t === url) return true;
  const strip = (s: string) => s.replace(/^https?:\/\//i, '').replace(/\/$/, '');
  return strip(t) === strip(url);
}

/**
 * Bare GitHub references in prose: "owner/repo#N". A lone "#N" is left alone: without the repository it is
 * as likely a heading, a colour or a list number.
 */
export const GITHUB_REF = /(?<![\w/.#@-])([A-Za-z][\w-]{0,38})\/([\w.-]*[A-Za-z][\w.-]*)#(\d{1,7})(?![\w#])/g;

export function githubRefUrl(owner: string, repo: string, n: string): string {
  return `https://github.com/${owner}/${repo}/issues/${n}`;
}
