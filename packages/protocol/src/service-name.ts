import { redact } from './observability.js';

/**
 * IDX-1912: what a background program IS, in words, from its command line and working folder ("tonia-hair preview", "Docker"), so no list shows
 * `Python -m http.server 8788 --bind 127.0.0.1 --directory …`. Pure text work: a command that says nothing gives null and the caller keeps its own name.
 */
export interface ServiceName {
  name: string;
  /** preview = a small file or dev server that can be started again at any time; app = a program of its own (Docker, a bridge); program = anything else. */
  role: 'preview' | 'app' | 'program';
}

const NAME_MAX = 60;
const cut = (s: string): string => (s.length > NAME_MAX ? `${s.slice(0, NAME_MAX - 1).trimEnd()}…` : s);
const base = (p: string): string => p.replace(/\/+$/, '').split('/').pop() ?? '';
/** Folder names that say nothing about what is inside: the folder above is used. */
const VAGUE = /^(site|dist|build|out|public|www|web|tmp|src|app|server|scripts?|bin|studio-preview)$/i;
const DEV = /\b(?:vite|next|astro|nuxt|remix|webpack(?:-dev-server)?|parcel|http-server|live-server|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:dev|preview))\b/;

/** The last telling piece of a folder path, or null (the home folder and a bare drive are not names). */
function folderWord(path: string | null | undefined, home: string | undefined): string | null {
  if (!path) return null;
  const p = path.replace(/\/+$/, '');
  if (p === '' || p === '~' || p === '.' || (home && p === home)) return null;
  const parts = p.split('/').filter((s) => s !== '');
  for (let i = parts.length - 1; i >= 0 && i >= parts.length - 3; i--) {
    const w = parts[i]!;
    // The app's own sandbox folder: its name is a date and a code, and nothing above it helps.
    if (/^\d{4}-\d\d-\d\d-.*sandbox/i.test(w)) return null;
    if (/[A-Za-z0-9]/.test(w) && w !== '~' && !VAGUE.test(w) && !(home && w === base(home))) return w;
  }
  return null;
}

/** What follows the script: a folder or a word that names what is served; numbers, addresses and flags do not. A path may hold spaces (`ps` prints no quotes). */
function argWord(rest: string, home: string | undefined): string | null {
  const text = rest.replace(/(^|\s)--?[A-Za-z][\w-]*(?:=\S+)?/g, ' ').replace(/(^|\s)(?:\d{1,5}|\d+\.\d+\.\d+\.\d+|localhost)(?=\s|$)/g, ' ').trim();
  if (text === '') return null;
  return text.includes('/') ? folderWord(text, home) : cut(text.split(/\s+/)[0]!);
}

export function serviceName(args: string, cwd: string | null, home?: string): ServiceName | null {
  const line = args.trim();
  const clean = (s: string): string => cut(redact(s, home === undefined ? {} : { home }).replace(/\s+/g, ' ').trim());
  const as = (what: string | null, kind: string, role: ServiceName['role']): ServiceName => ({ name: clean(what ? `${what} ${kind}` : kind.charAt(0).toUpperCase() + kind.slice(1)), role });
  const here = folderWord(cwd, home);

  const web = /\s-m\s+http\.server\b(.*)$/.exec(line);
  if (web) {
    const dir = /\s(?:--directory|-d)[ =](.+?)(?=\s--?[A-Za-z]|$)/.exec(web[1]!)?.[1]?.trim();
    return as((dir && dir !== '.' ? folderWord(dir, home) : null) ?? here, 'preview', 'preview');
  }
  // A Mac app's own program ("/Applications/Docker.app/…"); an interpreter inside a framework's .app is not one.
  const app = /^\/(?:.*\/)?([^/]+)\.app\/Contents\//.exec(line)?.[1];
  if (app && !/^(python|electron|node)$/i.test(app)) return { name: clean(app), role: 'app' };

  // An interpreter and its script, or a script run by itself. The interpreter's own path may hold spaces, so it is matched by its end.
  const run = /(?:^|\/)(?:python[\d.]*|node|bun|deno|ruby|perl|tsx)\s+(?:-\S+\s+)*(.+)$/i.exec(line);
  const body = run ? run[1]! : line;
  if (DEV.test(body.split(/\s--?/)[0]!)) return as(here, /\b(preview|start)\b/.test(body) ? 'preview' : 'dev server', 'preview');
  const script = /^(.*?\.(?:py|m?[jt]s|cjs|rb|pl|sh))(?=\s|$)(.*)$/i.exec(body);
  if (script) {
    const file = base(script[1]!);
    const stem = file.replace(/\.[a-z]+$/i, '');
    const own = script[1]!.includes('/') ? folderWord(script[1]!.slice(0, script[1]!.lastIndexOf('/')), home) : null;
    const absolute = script[1]!.startsWith('/');
    if (/serve(?!r)|preview/i.test(stem)) {
      const what = argWord(script[2]!, home) ?? (absolute ? own : here) ?? stem;
      return as(what, 'preview', 'preview');
    }
    const at = here ?? own;
    return { name: clean(at && at !== stem ? `${file} in ${at}` : file), role: 'program' };
  }
  if (!run && line.startsWith('/')) {
    // A program of its own: its file name (the path may hold spaces, so the last piece before the first flag).
    const file = base(line.split(/\s--?[A-Za-z]/)[0]!);
    if (/[A-Za-z]/.test(file)) return { name: clean(file), role: 'app' };
  }
  return null;
}
