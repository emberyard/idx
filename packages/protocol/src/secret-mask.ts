/**
 * Ticket 1909: the one function that hides a password, key or token in a text before the text becomes a record (a stored tool input, an
 * approval line, a log line, an index row, a notification). Pure, browser-safe, no imports.
 *
 * Only the VALUE is replaced, so a command stays readable: `echo '••••' | sudo -S whoami`. A reference (`$TOKEN`, `$(op read …)`,
 * `process.env.X`, `<password>`) is not a secret and stays. It never decides anything: nothing that runs is made from its result.
 *
 * Time is linear in the text: every pattern is anchored and bounded, and words are read by hand (`readWord`), never by a nested pattern.
 * All rules read the ORIGINAL text and only collect spans; the spans are merged and replaced once, so rules cannot disturb each other and a
 * second pass changes nothing.
 */
export const SECRET_MARK = '••••';

export interface HideSecretsOptions {
  /** What stands in for the value. Default `••••`. */
  mark?: string | undefined;
  /**
   * For a text a person decides on (an open approval card). A value that holds anything a shell could act on (a space, `;`, `|`, `&`, `<`,
   * `>`, a backtick, `$(`) stays visible, so hiding can never hide a command. Private key blocks stay visible too.
   */
  card?: boolean | undefined;
  /** Also hide the known token shapes wherever they stand (default true). */
  shapes?: boolean | undefined;
}

type Span = [start: number, end: number];

/** Token shapes that are secrets wherever they stand. Anchored at a word start, bounded, and with a digit where the prefix is a common word. */
export const SECRET_SHAPES: ReadonlyArray<{ has: string; re: RegExp }> = [
  { has: 'sk-', re: /(?<![A-Za-z0-9_-])sk-(?=[A-Za-z0-9_-]{0,300}\d)[A-Za-z0-9_-]{20,300}/g },
  { has: 'k_', re: /(?<![A-Za-z0-9_-])[srp]k_(?:live|test)_[A-Za-z0-9]{8,300}/g },
  { has: 'gh', re: /(?<![A-Za-z0-9_-])gh[pousr]_[A-Za-z0-9]{30,300}/g },
  { has: 'github_pat_', re: /(?<![A-Za-z0-9_-])github_pat_[A-Za-z0-9_]{30,300}/g },
  { has: 'glpat-', re: /(?<![A-Za-z0-9_-])glpat-[A-Za-z0-9_-]{16,300}/g },
  { has: 'xox', re: /(?<![A-Za-z0-9_-])xox[abeoprs]-[A-Za-z0-9-]{10,300}/g },
  { has: 'hooks.slack.com/', re: /(?<=hooks\.slack\.com\/)(?:services|workflows|triggers)\/[A-Za-z0-9/_-]{10,300}/g },
  { has: 'IA', re: /(?<![A-Za-z0-9_-])(?:AKIA|ASIA)[0-9A-Z]{16}(?![0-9A-Za-z])/g },
  { has: 'AIza', re: /(?<![A-Za-z0-9_-])AIza[0-9A-Za-z_-]{35}/g },
  { has: 'ya29.', re: /(?<![A-Za-z0-9_-])ya29\.[0-9A-Za-z_-]{20,2000}/g },
  { has: 'GOCSPX-', re: /(?<![A-Za-z0-9_-])GOCSPX-[0-9A-Za-z_-]{20,100}/g },
  { has: 'npm_', re: /(?<![A-Za-z0-9_-])npm_[A-Za-z0-9]{36}/g },
  { has: 'hf_', re: /(?<![A-Za-z0-9_-])hf_[A-Za-z0-9]{30,100}/g },
  { has: 'pypi-', re: /(?<![A-Za-z0-9_-])pypi-[A-Za-z0-9_-]{50,400}/g },
  { has: 'SG.', re: /(?<![A-Za-z0-9_-])SG\.[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{16,100}/g },
  { has: 'eyJ', re: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,4096}\.[A-Za-z0-9_-]{10,8192}\.[A-Za-z0-9_-]{10,2048}/g },
];

// ---- reading one shell word ----

interface Word { /** The value without its quotes. */ from: number; to: number; /** Where reading goes on. */ next: number; quote: '' | '"' | "'" }

const WORD_MAX = 4096;
const isSpace = (c: string): boolean => c === ' ' || c === '\t';
const isStop = (c: string): boolean => c === '' || c === '\n' || c === '\r' || c === ';' || c === '|' || c === '&' || c === '<' || c === '>' || c === '(' || c === ')';

/**
 * The shell word at `i` (spaces skipped), or null at a separator. A quoted word is read to its own closing quote, also when the quotes are
 * escaped because the command stands inside another string (`bash -c "echo \"x\" | …"`). Parts are never joined over a quote: a missing
 * closing quote must not swallow the rest of a line.
 */
function readWord(t: string, i: number): Word | null {
  while (isSpace(t.charAt(i))) i++;
  let q = i;
  while (t.charAt(q) === '\\' && q - i < 8) q++;
  const c = t.charAt(q);
  if (c === '"' || c === "'") {
    const open = t.slice(i, q + 1);
    const from = q + 1;
    const limit = Math.min(t.length, from + WORD_MAX);
    for (let k = from; k < limit; k++) {
      const ch = t.charAt(k);
      if (open.length === 1) {
        if (ch === '\\' && c === '"') { k++; continue; }
        if (ch === c) return { from, to: k, next: k + 1, quote: c };
      } else if (ch === '\\' && t.startsWith(open, k)) return { from, to: k, next: k + open.length, quote: c };
    }
    return null;
  }
  let k = i;
  const limit = Math.min(t.length, i + WORD_MAX);
  while (k < limit) {
    const ch = t.charAt(k);
    if (ch === '$' && (t.charAt(k + 1) === '(' || t.charAt(k + 1) === '{')) {
      const close = t.charAt(k + 1) === '(' ? ')' : '}';
      let end = k + 2;
      while (end < limit && t.charAt(end) !== close && t.charAt(end) !== '\n') end++;
      if (end >= limit || t.charAt(end) === '\n') break;
      k = end + 1;
      continue;
    }
    if (ch === '`') {
      // Only at a word's start is it a command's output; later it closes the text around the word.
      if (k !== i) break;
      let end = k + 1;
      while (end < limit && t.charAt(end) !== '`' && t.charAt(end) !== '\n') end++;
      if (end >= limit || t.charAt(end) === '\n') break;
      k = end + 1;
      continue;
    }
    if (isSpace(ch) || isStop(ch) || ch === '"' || ch === "'") break;
    if (ch === '\\') {
      const after = t.charAt(k + 1);
      if (after === '"' || after === "'" || after === '\n' || after === '') break;
      k += 2;
      continue;
    }
    k++;
  }
  const to = Math.min(k, t.length);
  return to === i ? null : { from: i, to, next: to, quote: '' };
}

// ---- what is not a secret ----

const PLACEHOLDER = /^(?:%[A-Za-z_]\w*%|<[^<>]*>|\{\{[^}]*\}\}|\{[A-Za-z_][\w.]*\}|\*+|[xX]{3,}|\.{2,}|…+|-|•.*|\[(?:redacted|secret|hidden)[^\]]*\]?)$/;
const CODE_REF = /^(?:process\.env|os\.(?:environ|getenv)|import\.meta|env\.|ENV\[|secrets\.|vars\.)/;

/** A value that names a secret held elsewhere, or that is already hidden. */
function isReference(v: string, quote: Word['quote']): boolean {
  if (v === '' || PLACEHOLDER.test(v) || CODE_REF.test(v)) return true;
  if (quote === "'") return /^\$\{?[A-Z_][A-Z0-9_]*\}?$/.test(v);
  return /^\$\{?[A-Za-z_@*#0-9][^\s$`]*\}?$/.test(v) || (v.startsWith('$(') && v.endsWith(')')) || (v.length > 1 && v.startsWith('`') && v.endsWith('`'));
}

const NOT_A_VALUE = new Set(['to', 'or', 'and', 'is', 'as', 'at', 'by', 'in', 'on', 'of', 'if', 'the', 'a', 'an', 'for', 'from', 'with', 'when', 'was', 'are', 'flag', 'flags', 'option',
  'options', 'value', 'values', 'argument', 'must', 'can', 'not', 'needed', 'required', 'instead', 'via', 'which', 'that', 'then', 'will', 'should', 'stdin', 'true', 'false', 'none',
  'null', 'undefined', 'yes', 'no', 'prompt', 'string', 'str', 'text', 'nil']);
const NAMING_WORDS = /pass|token|secret|key|string|text|required|bearer|basic|credential|placeholder|undefined/i;
const isPath = (v: string): boolean => /^(?:~|\.{1,2})?\/[\w.@-]+(?:\/|$)/.test(v) || /^(?:~|\.{1,2})\//.test(v) || /^[A-Za-z]:\\/.test(v);

/** A quoted value next to a secret's name that reads as a real value, not as a label, a sentence or a message key. */
function literal(v: string, strong: boolean): boolean {
  if (v.length < 3 || /\s/.test(v) || isPath(v) || NOT_A_VALUE.has(v.toLowerCase())) return false;
  if (strong) return !(/^[A-Za-z]+$/.test(v) && NAMING_WORDS.test(v));
  // A key or token has a digit, or is one long run; `'accountMove:'` and `'auth.token.missing'` are names in code.
  return (v.length >= 6 && /\d/.test(v)) || /^[A-Za-z]{20,}$/.test(v);
}

// ---- names that carry a secret ----

const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;
const PLAIN_KEY = /(?:^|_)(?:PUBLIC|PUBLISHABLE|PRIMARY|FOREIGN|PARTITION|SORT|CACHE|GROUP|ROW|QUERY|STORAGE|SHORTCUT|HOT|MAP|SETTINGS?)_KEY$/;

/** `password` = any value is a secret; `token` = a value must look like one. Null = not a secret's name. */
function secretName(name: string): 'password' | 'token' | null {
  const upper = ENV_NAME.test(name);
  const n = name.replace(/[-_.]/g, '').toLowerCase();
  if (/(?:password|passwd|passphrase)$/.test(n)) return 'password';
  if (upper && (/(?:^|_)(?:PASS|PW)$/.test(name) || /[A-Z0-9]_PWD$/.test(name))) return 'password';
  if (/^(?:max|min|num|next|prev|page|total|input|output|stop|pad|eos|bos|unk)/.test(n) && n.endsWith('token')) return null;
  if (/(?:token|secret|apikey|accesskey|secretkey|privatekey|authkey|signingkey|encryptionkey|credentials?)$/.test(n)) return 'token';
  if (/(?:^|x|amz)(?:signature|sig)$/.test(n)) return 'token';
  if (upper && name.endsWith('_KEY') && !PLAIN_KEY.test(name)) return 'token';
  return null;
}

/** Key names of a tool's input (`{ password: "…" }`): the same rule, on a whole value. */
const hidesField = (key: string, v: string): boolean => {
  const kind = secretName(key);
  return kind !== null && !isReference(v, '') && literal(v, kind === 'password') && (kind === 'password' || /\d/.test(v));
};

const isNameChar = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 45;

/** `NAME=value`, `name: value`, `"name": "value"`, `?name=value`: found from the `=` or `:` backwards, so ordinary text costs one look per sign. */
function assignments(t: string, sign: '=' | ':', add: (w: Word) => void): void {
  for (let at = t.indexOf(sign); at >= 0; at = t.indexOf(sign, at + 1)) {
    let e = at;
    while (e > 0 && at - e < 2 && isSpace(t.charAt(e - 1))) e--;
    const spaced = e < at;
    let quotedName = false;
    if (t.charAt(e - 1) === '"' || t.charAt(e - 1) === "'") {
      quotedName = true;
      e--;
      for (let n = 0; n < 8 && t.charAt(e - 1) === '\\'; n++) e--;
    }
    let s = e;
    while (s > 0 && e - s < 80 && isNameChar(t.charCodeAt(s - 1))) s--;
    if (e - s < 2) continue;
    const name = t.slice(s, e).replace(/^-+/, '');
    const kind = secretName(name);
    if (kind === null) continue;
    const after = t.charAt(at + 1);
    if (sign === '=' && (after === '=' || after === '>' || after === '~')) continue;
    if (sign === ':' && (after === ':' || after === '/' || after === '=')) continue;
    const w = readWord(t, at + 1);
    if (!w) continue;
    const gap = isSpace(after) || spaced;
    const v = t.slice(w.from, w.to);
    if (isReference(v, w.quote)) continue;
    const strong = kind === 'password';
    const env = ENV_NAME.test(name);
    if (w.quote !== '') {
      if (env && sign === '=' && !gap ? !isPath(v) : literal(v, strong)) { add(w); at = Math.max(at, w.to - 1); }
      continue;
    }
    const nextCh = t.charAt(w.next);
    if (nextCh === '(' || nextCh === '[') continue; // a call, not a value
    const value = v.replace(/[,.}\]]{1,8}$/, '');
    const low = value.toLowerCase();
    if (value === '' || isPath(value) || isReference(value, '') || low === name.toLowerCase() || NOT_A_VALUE.has(low) || /^[{[]/.test(value)) continue;
    const word: Word = { ...w, to: w.from + value.length };
    if (sign === '=') {
      if (gap) continue; // `token = value` without quotes is code, never a literal
      // `PGPASSWORD=x`, `API_KEY=x` in a shell line or an env file; lower case is also how code passes an argument.
      if (env || (strong ? value.length >= 3 && !/^[a-z]\w*\.\w/i.test(value) && nextCh !== ')' : value.length >= 6 && /\d/.test(value))) { add(word); at = Math.max(at, word.to - 1); }
      continue;
    }
    // `password: hunter22`, `X-Api-Key: abc123`: a digit tells a value from a type or a sentence.
    if (!quotedName && value.length >= 6 && /\d/.test(value)) add(word);
  }
}

// ---- commands ----

const ARG = `(?:\\\\?["'][^"'\\n]{0,80}["']|[^\\s"';|&]{1,80})`;
const SUDO_S = `sudo(?:\\s{1,4}(?:-[ugphUCTrtDR]\\s{1,4}${ARG}|-{1,2}[A-Za-z][\\w-]{0,40}(?:=[^\\s;|&]{0,80})?)){0,8}?\\s{1,4}(?:-[A-Za-z]{0,8}S[A-Za-z]{0,8}(?![\\w-])|--stdin(?![\\w-]))`;
/** What reads a password from the text piped into it. Tried only at a `|` that follows an echo or printf. */
const PIPE_READER = new RegExp(`\\|&?\\s{0,20}(?:\\\\\\n\\s{0,20})?(?:ssh\\s[^|;&\\n]{0,300}?\\\\?["']\\s{0,4})?(?:(?:env|command|exec|nohup|time)\\s{1,4}|[A-Za-z_]\\w{0,60}=[^\\s;|&]{0,200}\\s{1,4}){0,4}(?:[\\w./-]{0,80}\\/)?(?:${[
  SUDO_S,
  'su(?=\\s|$)', 'chpasswd\\b', 'passwd\\b', 'smbpasswd\\b', 'sshpass\\b', 'kinit\\b', 'cryptsetup\\b', 'security\\s',
  '(?:gh|wrangler|fly|flyctl|vercel|npx\\s{1,4}(?:wrangler|vercel))\\s[^|;&\\n]{0,60}?\\b(?:secrets?|env)\\s{1,4}(?:set|put|add|import)\\b',
  '[\\w.-]{1,40}\\s[^|;&\\n]{0,300}?--?(?:password-stdin|with-token|passphrase-fd|password-fd|stdinpass|token-stdin)\\b',
  'openssl\\s[^|;&\\n]{0,300}?-pass(?:in|out)?\\s{1,4}stdin\\b',
].join('|')})`, 'y');

/** `echo 'pw' | sudo -S …`, `printf '%s\n' pw | sudo -S`, `(echo pw; cat) | su`, `echo user:pw | chpasswd`. */
function piped(t: string, add: (w: Word) => void): void {
  if (!t.includes('|')) return;
  const re = /(?<![\w.-])(?:echo|printf|print|yes)(?=[ \t])/g;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const words: Word[] = [];
    let i = m.index + m[0].length;
    let w = readWord(t, i);
    while (w && words.length < 12) { words.push(w); i = w.next; w = readWord(t, i); }
    if (words.length === 0 || w) continue;
    const tail = /[ \t]{0,20}(?:;[ \t]{0,20}cat(?:[ \t]{1,4}-)?[ \t]{0,20};?[ \t]{0,20})?[)}]?[ \t]{0,20}(?=\|)/y;
    tail.lastIndex = i;
    const gap = tail.exec(t);
    if (!gap) continue;
    PIPE_READER.lastIndex = i + gap[0].length;
    const reader = PIPE_READER.exec(t);
    if (!reader) continue;
    const pairs = reader[0].endsWith('chpasswd');
    const values = words.filter((x) => !(x.quote === '' && /^-[neE]{1,3}$/.test(t.slice(x.from, x.to))));
    if (m[0] === 'printf' && values.length > 1 && t.slice(values[0]!.from, values[0]!.to).includes('%')) values.shift();
    for (const v of values) {
      const text = t.slice(v.from, v.to);
      const end = /(?:\\{1,4}n){1,4}$/.exec(text);
      const colon = pairs ? text.indexOf(':') : -1;
      add({ ...v, from: v.from + colon + 1, to: v.to - (end ? end[0].length : 0) });
    }
  }
}

const SUDO_ANYWHERE = new RegExp(`\\b${SUDO_S}`, 'g');
/** `sudo -S cmd <<< 'pw'`, and the first line of `sudo -S cmd <<EOF`. */
function fedSudo(t: string, add: (w: Word) => void): void {
  if (!t.includes('<<') || !t.includes('sudo')) return;
  SUDO_ANYWHERE.lastIndex = 0;
  for (let m = SUDO_ANYWHERE.exec(t); m; m = SUDO_ANYWHERE.exec(t)) {
    const from = m.index + m[0].length;
    const ahead = t.slice(from, from + 2000);
    const nl = ahead.indexOf('\n');
    const line = nl < 0 ? ahead : ahead.slice(0, nl);
    const here = line.indexOf('<<');
    if (here < 0) continue;
    if (line.startsWith('<<<', here)) { const w = readWord(t, from + here + 3); if (w) add(w); continue; }
    const mark = /^<<-?\s{0,4}\\?["']?(\w{1,40})/.exec(line.slice(here));
    if (!mark || nl < 0) continue;
    const first = ahead.slice(nl + 1).split('\n', 1)[0]!.trimEnd();
    if (first !== '' && first.length <= 200 && first.trim() !== mark[1]) add({ from: from + nl + 1, to: from + nl + 1 + first.length, next: 0, quote: "'" });
  }
}

interface ToolFlag { tool: RegExp; flag: string; /** `-pVALUE`, `-p VALUE`, or both. */ form: 'joined' | 'apart' | 'both'; /** Only after this word. */ after?: RegExp; /** The value is `user:password`: only what follows this sign. */ split?: string }
/** Short flags that carry a password. A flag is listed with its tool because the same letter is a port or a path elsewhere (`psql -p 5432`). */
const TOOL_FLAGS: readonly ToolFlag[] = [
  { tool: /^sshpass$/, flag: '-p', form: 'both' },
  { tool: /^(?:mysql\w*|mariadb[\w-]*)$/, flag: '-p', form: 'joined' },
  { tool: /^mongo\w*$/, flag: '-p', form: 'both' },
  { tool: /^redis-cli$/, flag: '-a', form: 'both' },
  { tool: /^(?:sqlcmd|bcp)$/, flag: '-P', form: 'both' },
  { tool: /^ldap\w+$/, flag: '-w', form: 'both' },
  { tool: /^(?:curl|curlie)$/, flag: '-u', form: 'both', split: ':' },
  { tool: /^(?:curl|curlie)$/, flag: '--user', form: 'both', split: ':' },
  { tool: /^(?:curl|curlie)$/, flag: '-U', form: 'both', split: ':' },
  { tool: /^(?:curl|curlie)$/, flag: '--proxy-user', form: 'both', split: ':' },
  { tool: /^(?:smbclient|rpcclient|net)$/, flag: '-U', form: 'both', split: '%' },
  { tool: /^(?:docker|podman|nerdctl|helm|oras|skopeo|crane|az|oc)$/, flag: '-p', form: 'both', after: /^login$/ },
  { tool: /^(?:zip|unzip|zipcloak)$/, flag: '-P', form: 'both' },
  { tool: /^(?:7z\w*|rar|unrar)$/, flag: '-p', form: 'joined' },
  { tool: /^security$/, flag: '-w', form: 'apart', after: /^add-(?:generic|internet)-password$/ },
  { tool: /^security$/, flag: '-p', form: 'apart', after: /^(?:unlock|create)-keychain$/ },
  { tool: /^security$/, flag: '-k', form: 'apart', after: /^set-key-partition-list$/ },
  { tool: /^security$/, flag: '-P', form: 'apart', after: /^import$/ },
];
const TOOL_WORD = /(?<![\w-])(?:sshpass|mysql\w{0,20}|mariadb[\w-]{0,20}|mongo\w{0,20}|redis-cli|sqlcmd|bcp|ldap\w{1,20}|curl|curlie|smbclient|rpcclient|net|docker|podman|nerdctl|helm|oras|skopeo|crane|az|oc|zip|unzip|zipcloak|7z\w{0,4}|rar|unrar|security)(?=[ \t])/g;
const CARRIED_ON = /[ \t]{0,20}\\\r?\n[ \t]{0,80}/y;

function toolFlags(t: string, add: (w: Word) => void): void {
  TOOL_WORD.lastIndex = 0;
  for (let m = TOOL_WORD.exec(t); m; m = TOOL_WORD.exec(t)) {
    const rules = TOOL_FLAGS.filter((f) => f.tool.test(m![0]));
    const said: string[] = [];
    let i = m.index + m[0].length;
    for (let n = 0; n < 60; n++) {
      let w = readWord(t, i);
      if (!w) {
        // A line carried on with a backslash is the same command.
        CARRIED_ON.lastIndex = i;
        const on = CARRIED_ON.exec(t);
        w = on ? readWord(t, i + on[0].length) : null;
        if (!w) break;
      }
      i = w.next;
      if (w.quote !== '') continue;
      const text = t.slice(w.from, w.to);
      if (!text.startsWith('-')) { if (said.length < 12) said.push(text); continue; }
      for (const f of rules) {
        if (!text.startsWith(f.flag) || (f.after !== undefined && !said.some((x) => f.after!.test(x)))) continue;
        let v: Word | null = null;
        if (text === f.flag) {
          const joined = /["'\\]/.test(t.charAt(w.next));
          if (joined ? f.form === 'apart' : f.form === 'joined') continue;
          v = readWord(t, w.next);
          if (!v || (v.quote === '' && t.charAt(v.from) === '-')) continue;
          i = v.next;
        } else if (f.flag.startsWith('--')) {
          if (!text.startsWith(`${f.flag}=`)) continue;
          v = text.length > f.flag.length + 1 ? { ...w, from: w.from + f.flag.length + 1 } : readWord(t, w.next);
        } else if (f.form !== 'apart') v = { ...w, from: w.from + f.flag.length };
        if (!v) continue;
        if (f.split !== undefined) {
          const at = t.slice(v.from, v.to).indexOf(f.split);
          if (at < 0) continue;
          v = { ...v, from: v.from + at + 1 };
        }
        add(v);
        break;
      }
    }
  }
}

const LONG_FLAG = /(?<![\w-])--?(?:[A-Za-z]\w{0,30}-){0,3}(?:password|passwd|passphrase|pass|pwd|token|secret|api-?key|access-?key|secret-?key|private-?key|credentials?|newPassword|adminPassword|oldPassword|passin|passout)(=|[ \t]{1,8})/gi;

/** `--password x`, `--token=x`, `-password x`, `-passin pass:x`, on any tool. */
function longFlags(t: string, add: (w: Word) => void): void {
  LONG_FLAG.lastIndex = 0;
  for (let m = LONG_FLAG.exec(t); m; m = LONG_FLAG.exec(t)) {
    const w = readWord(t, m.index + m[0].length);
    if (!w) continue;
    const flag = m[0].slice(0, m[0].length - m[1]!.length);
    let from = w.from;
    let v = t.slice(from, w.to);
    // openssl: `pass:x` holds the value; `env:X`, `file:x`, `stdin` point at it.
    if (/pass(?:in|out)?$/i.test(flag)) {
      if (/^(?:env:|file:|fd:|stdin$)/.test(v)) continue;
      if (v.startsWith('pass:')) { from += 5; v = v.slice(5); } else if (/pass(?:in|out)$/i.test(flag)) continue;
    }
    if (w.quote === '') v = v.replace(/[,.}\]]{1,8}$/, '');
    if (v === '' || NOT_A_VALUE.has(v.toLowerCase()) || isPath(v)) continue;
    if (w.quote === '' && m[1] !== '=' && v.startsWith('-')) continue;
    if (/^(?:id|type|env|src|file|fd)[=:]/.test(v)) continue; // `docker build --secret id=…`: a pointer to a secret
    if (/key$/i.test(flag) && /\.(?:pem|key|json|p8|p12|pub)$/i.test(v)) continue;
    add({ ...w, from, to: from + v.length });
  }
}

const AUTH_HEADER = /\bauthorization\\?["']?\s{0,3}[:=]\s{0,3}\\?["']?\s?(?:(bearer|basic|token|apikey|digest|negotiate)\s{1,3})?([^\s"'\\,;<>|&()]{6,4096})/gi;
const BEARER = /\bbearer\s{1,3}([A-Za-z0-9._~+/=-]{8,4096})/gi;
const COOKIE = /\bcookie\s{0,2}:\s{0,3}(?=[\w.-]{1,80}=)([^\n"'\\]{3,4096})/gi;
const URL_LOGIN = /:\/\/[^\s/:@"'<>?#\\]{0,200}:([^\s/"'<>\\]{1,400})(?=@)/g;
/** AppleScript's administrator prompt, answered in the script itself. */
const ADMIN_SCRIPT = /\bpassword\s{1,4}\\?"([^"\\\n]{1,200})(?=\\?"\s{1,4}with\s{1,4}administrator\b)/gi;
const EXPECT_SEND = /assword[^\n]{0,60}\n?[^\n]{0,40}?\bsend\s{1,4}(?:--\s{1,4})?\\?["']([^"'\n\\]{1,200})/gi;

/** Patterns whose last group is the value and also ends the match. */
function lastGroup(t: string, re: RegExp, add: (from: number, to: number, v: string, m: RegExpExecArray) => void): void {
  re.lastIndex = 0;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const v = m[m.length - 1]!;
    const to = m.index + m[0].length;
    add(to - v.length, to, v, m);
  }
}

const looksRandom = (v: string): boolean => /\d/.test(v) || (v.length >= 24 && !/^[a-z]+(?:[-._/][a-z]+)*$/i.test(v));

function privateKeys(t: string, add: (from: number, to: number) => void): void {
  if (!t.includes('PRIVATE KEY-----')) return;
  const re = /-----BEGIN [A-Z ]{0,40}PRIVATE KEY-----/g;
  for (let m = re.exec(t); m; m = re.exec(t)) {
    const from = m.index + m[0].length;
    const near = t.slice(from, from + 20_000);
    const end = near.search(/-----(?:END|BEGIN) [A-Z ]{0,40}PRIVATE KEY-----/);
    const to = from + (end >= 0 ? end : /^[A-Za-z0-9+/=\s\\:,-]*/.exec(near)![0].length);
    if (t.slice(from, to).trim() !== '') add(from, to);
    re.lastIndex = Math.max(re.lastIndex, to);
  }
}

/** Where the values are, merged and in order. */
export function secretSpans(t: string, o: HideSecretsOptions = {}): Span[] {
  if (t.length < 5) return [];
  const mark = o.mark ?? SECRET_MARK;
  const spans: Span[] = [];
  const put = (from: number, to: number, quote: Word['quote'] = ''): void => {
    if (to <= from) return;
    const v = t.slice(from, to);
    if (v.startsWith(mark) || isReference(v, quote)) return;
    if (o.card === true && /[\s;|&<>`]|\$\(/.test(v)) return;
    spans.push([from, to]);
  };
  const word = (w: Word): void => put(w.from, w.to, w.quote);
  const loose = (from: number, to: number): void => put(from, to);
  piped(t, word);
  fedSudo(t, word);
  toolFlags(t, word);
  if (t.includes('-')) longFlags(t, word);
  assignments(t, '=', word);
  assignments(t, ':', word);
  if (t.includes('://') && t.includes('@')) lastGroup(t, URL_LOGIN, loose);
  lastGroup(t, AUTH_HEADER, (f, e, v, m) => { if (m[1] !== undefined ? looksRandom(v) || v.length >= 16 : /\d/.test(v) && v.length >= 16) put(f, e); });
  lastGroup(t, BEARER, (f, e, v) => { if (looksRandom(v)) put(f, e); });
  lastGroup(t, COOKIE, loose);
  if (t.includes('administrator')) lastGroup(t, ADMIN_SCRIPT, loose);
  if (t.includes('assword') && t.includes('send')) lastGroup(t, EXPECT_SEND, loose);
  if (o.shapes !== false) {
    for (const s of SECRET_SHAPES) {
      if (!t.includes(s.has)) continue;
      s.re.lastIndex = 0;
      for (let m = s.re.exec(t); m; m = s.re.exec(t)) put(m.index, m.index + m[0].length);
    }
  }
  if (o.card !== true) privateKeys(t, (f, e) => { if (!t.slice(f, e).trim().startsWith(mark)) spans.push([f, e]); });
  if (spans.length < 2) return spans;
  spans.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Span[] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last && s[0] < last[1]) last[1] = Math.max(last[1], s[1]); else out.push([s[0], s[1]]);
  }
  return out;
}

/** The text with every secret value replaced. The same string comes back when there is nothing to hide. */
export function hideSecrets(text: string, o: HideSecretsOptions = {}): string {
  const spans = secretSpans(text, o);
  if (spans.length === 0) return text;
  const mark = o.mark ?? SECRET_MARK;
  let out = '';
  let at = 0;
  for (const [from, to] of spans) { out += text.slice(at, from) + mark; at = to; }
  return out + text.slice(at);
}

const TOO_COMMON = /^(?:\d{1,5}|root|admin|user|test|guest|postgres|mysql|redis|localhost|password|passwd|secret|token|true|false|null|none|example)$/i;

/** The values a command holds, to hide the same words where its output repeats them. Short and common words are left out. */
export function secretValues(text: string): string[] {
  return [...new Set(secretSpans(text).map(([f, e]) => text.slice(f, e)))].filter((v) => v.length >= 4 && v.length <= 400 && !TOO_COMMON.test(v));
}

const wordChar = (c: string): boolean => /[A-Za-z0-9_]/.test(c);

/** `text` with whole-word repeats of `values` hidden. */
export function hideValues(text: string, values: readonly string[], mark: string = SECRET_MARK): string {
  let out = text;
  for (const v of values) {
    if (v === '' || !out.includes(v)) continue;
    let next = '';
    let from = 0;
    for (let at = out.indexOf(v); at >= 0; at = out.indexOf(v, at + v.length)) {
      const inside = (wordChar(v.charAt(0)) && wordChar(out.charAt(at - 1))) || (wordChar(v.charAt(v.length - 1)) && wordChar(out.charAt(at + v.length)));
      if (inside) continue;
      next += out.slice(from, at) + mark;
      from = at + v.length;
    }
    out = next + out.slice(from);
  }
  return out;
}

/** Fields that point at something (a path, an id): used to open files and match rows, never text that holds a secret. */
const POINTER_FIELDS = new Set(['file_path', 'notebook_path', 'path', 'paths', 'cwd', 'id', 'taskId', 'toolUseId', 'parentTaskId', 'outputFile', 'type', 'name']);

/**
 * `hideSecrets` on every string inside a JSON value: a tool's input, a notice. A field named like a secret (`password`, `apiKey`) loses its
 * whole value, and so does the item after a secret flag in a list of arguments. The same object comes back when nothing changed.
 */
export function hideSecretsIn<T>(value: T, o: HideSecretsOptions = {}): T {
  const mark = o.mark ?? SECRET_MARK;
  const card = (v: string): boolean => o.card === true && /[\s;|&<>`]|\$\(/.test(v);
  const walk = (v: unknown, depth: number): unknown => {
    if (typeof v === 'string') return hideSecrets(v, o);
    if (v === null || typeof v !== 'object' || depth > 12) return v;
    if (Array.isArray(v)) {
      let changed = false;
      const next = v.map((x: unknown, i) => {
        const before: unknown = i > 0 ? v[i - 1] : undefined;
        const flagged = typeof x === 'string' && typeof before === 'string' && x !== '' && !x.startsWith('-') && /^--?[A-Za-z][\w-]*$/.test(before)
          && secretName(before.replace(/^-+/, '')) !== null && !isReference(x, '') && !isPath(x) && !card(x);
        const y = flagged ? mark : walk(x, depth + 1);
        if (y !== x) changed = true;
        return y;
      });
      return changed ? next : v;
    }
    let out: Record<string, unknown> | undefined;
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (POINTER_FIELDS.has(k)) continue;
      const y = typeof x === 'string' && hidesField(k, x) && !card(x) ? mark : walk(x, depth + 1);
      if (y !== x) { out ??= { ...(v as Record<string, unknown>) }; out[k] = y; }
    }
    return out ?? v;
  };
  return walk(value, 0) as T;
}
