/**
 * IDX-933: the emails IDX sends, each built from the kit (`./kit`). One function per type; each returns the subject, the preheader (the
 * grey line an inbox shows after the subject), the HTML and a plain-text part that stands on its own.
 *
 * Types (purpose → sender):
 * - Risky action (alerts, urgent): Bypass ran something that cannot be taken back, is public or costs money. Its own email at once.
 * - Bypass activity (activity, notable): the other risky kinds Bypass ran, grouped by chat, at most one email every few minutes.
 * - Chat finished / failed (activity / alerts): a chat you left running ended.
 * - Usage limit (activity / alerts): an account is close to, or at, its usage limit.
 * - Release (releases): a new version, what is new, better and fixed.
 */
import { LIMIT_VIEW } from '../config-limits.js';
import { PRODUCT_NAME } from '../config.js';
import { BYPASS_HELD, type HeldCategory } from '../config-bypass.js';
import { EMAIL, EMAIL_COLORS, type EmailPurpose, type EmailTier, type UndoVerdict } from '../config-email.js';
import { redact } from '../observability.js';
import { costOf, gitPush, commandsOf, touchedBy, undoPlan, type UndoPlan } from './facts.js';
import { Plain, banner, button, chip, doc, esc, facts, kicker, link, note, quote, row, section, title, ty, well, where } from './kit.js';

const E = EMAIL.copy;
const C = EMAIL_COLORS.light;

export interface RenderedEmail { purpose: EmailPurpose; tier: EmailTier; subject: string; preheader: string; html: string; text: string }

export interface EmailContext {
  now: number;
  /** IANA time zone for the times shown (tests pin one); default: the machine's. */
  timeZone?: string | undefined;
  /** The home folder: shown as ~ in paths. */
  home?: string | undefined;
  /** Marks the email as a sample (Settings ▸ Send a sample, the design matrix). */
  sample?: boolean | undefined;
}

/** A chat an email talks about, with what it is doing as the email goes out. */
export interface EmailChat {
  sessionId: string;
  project: string;
  chat: string;
  /** The CLI's display name (Claude, Gemini, …). */
  cli?: string | undefined;
  /** Where Open the chat goes (the phone web app); null = no link (the email says how to open it instead). */
  url?: string | null | undefined;
  /** The chat's state now: working, needs_you, done, error, idle, or gone. */
  status?: string | undefined;
  /** The agent's last words in the chat (its latest text), for Why. */
  said?: string | undefined;
}

/** One request Bypass ran without asking. */
export interface BypassAction {
  id: string;
  ts: number;
  tool: string;
  command: string;
  kinds: HeldCategory[];
  reasons: string[];
  /** The agent's own reason for the step (Claude's Bash `description`). */
  why?: string | undefined;
  chat: EmailChat;
}

// ---- shared bits ------------------------------------------------------------------------------------------------------------------

function clock(ms: number, tz?: string, seconds = false): string {
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), hour12: false, ...(tz ? { timeZone: tz } : {}) }).format(ms);
}

/** Secrets out (counted), home folder as ~. */
function masked(t: string, home?: string): { text: string; hidden: number } {
  const out = redact(t, { home });
  const count = (s: string): number => (s.match(/\[redacted[^\]]*\]/g) ?? []).length;
  return { text: out, hidden: Math.max(0, count(out) - count(t)) };
}

/** The command as the email shows it: masked, and cut only past `EMAIL.commandChars` (the email says so). */
function shownCommand(command: string, home?: string): { text: string; hidden: number; cut: string } {
  const m = masked(command.replace(/\r\n?/g, '\n').trimEnd(), home);
  if (m.text.length <= EMAIL.commandChars) return { ...m, cut: '' };
  return { text: `${m.text.slice(0, EMAIL.commandChars)}…`, hidden: m.hidden, cut: E.longCommand(EMAIL.commandChars, m.text.length) };
}

/** The agent's last words: its final few lines, short. */
function lastWords(said: string | undefined, home?: string): string {
  const lines = masked(said ?? '', home).text.split('\n').map((l) => l.trim()).filter(Boolean);
  let out = lines.slice(-EMAIL.saidLines).join('\n');
  if (out.length > EMAIL.saidChars) out = `…${out.slice(out.length - EMAIL.saidChars + 1).replace(/^\S*\s/, '')}`;
  return out;
}

/** A request with no command text (an MCP call) shows its tool name instead of an empty block. */
const withCommand = (a: BypassAction): BypassAction => (a.command.trim() === '' ? { ...a, command: a.tool } : a);
const labelOf = (k: HeldCategory): string => BYPASS_HELD.categories[k]?.label ?? k;
const tierOfKinds = (kinds: readonly HeldCategory[]): 'urgent' | 'notable' => (kinds.some((k) => EMAIL.tierOf[k] === 'urgent') ? 'urgent' : 'notable');
const verdictTier: Record<UndoVerdict, EmailTier> = { yes: 'good', partly: 'notable', no: 'urgent', unknown: 'routine' };
const statusTier = (s: string | undefined): EmailTier => (s === 'error' ? 'urgent' : s === 'needs_you' ? 'notable' : s === 'done' ? 'good' : 'routine');
const statusLine = (c: EmailChat): string => E.statusNow[c.status ?? ''] ?? '';
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
const listWords = (xs: readonly string[]): string => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** What a risky action is, as a headline: "Force-pushed to main", "A secret was sent off your Mac". */
export function headlineOf(a: Pick<BypassAction, 'command' | 'kinds'>): string {
  const k = a.kinds.find((x) => EMAIL.tierOf[x] === 'urgent') ?? a.kinds[0];
  switch (k) {
    case 'force-push': {
      const p = commandsOf(a.command).map(gitPush).find((x) => x?.force);
      const b = p?.branches[0];
      return b ? `Force-pushed to ${b}` : 'Force-pushed to the main branch';
    }
    case 'secret': return 'A secret was sent off your Mac';
    case 'spend': { const c = costOf(a.command, ['spend']); return c?.provider ? `Started something that costs money on ${c.provider}` : 'Started something that costs money'; }
    case 'delete-outside': return 'Deleted files outside the project';
    case 'remote-delete': return 'Deleted something in another service';
    case 'publish': return 'Published or deployed';
    case 'system': return 'Used admin rights or changed a system setting';
    case 'guardrail': return 'Changed a safeguard';
    case 'write-outside': return 'Wrote outside your home folder';
    case 'pipe-to-shell': return 'Ran a downloaded script';
    case 'download': return 'Downloaded a model';
    default: return 'Ran a kind you asked to be told about';
  }
}

function footer(ctx: EmailContext, why: string, where: string = E.settingsBypass): string[] {
  return [esc(E.footerWhy(why)), esc(E.footerChange(where)), ...(ctx.sample ? [esc(E.sample)] : [])];
}

function openBlock(chat: EmailChat, plain: Plain, hint: string = E.openHint): string {
  if (chat.url) {
    plain.blank().line(`${E.open}: ${chat.url}`).line(hint);
    return row(button(chat.url, E.open) + (hint ? note(esc(hint), 10) : ''), 28, 0);
  }
  plain.blank().line(E.noLink(PRODUCT_NAME));
  return row(note(esc(E.noLink(PRODUCT_NAME)), 0, 'muted'), 24, 0);
}

/**
 * One action's full story, in the order a worried reader needs it: what ran (and the way to the chat), what it touched, how to undo
 * it, what it could cost, then why the agent did it.
 */
function actionBlocks(a: BypassAction, ctx: EmailContext, plain: Plain, opts: { showWhere: boolean; open?: boolean; chips?: boolean }): string {
  const cmd = shownCommand(a.command, ctx.home);
  const meta = [a.chat.cli, a.tool, clock(a.ts, ctx.timeZone, true), cmd.hidden > 0 ? E.hidden(cmd.hidden) : ''].filter(Boolean).join(' · ');
  const out: string[] = [];
  const kinds = [...new Set(a.kinds)];
  // The headline already names the kind of a single alert; the chips only help when several actions share one email.
  const chips = opts.chips ? `<div style="margin:0 0 10px;">${kinds.map((k) => chip(labelOf(k), EMAIL.tierOf[k] === 'urgent' ? 'urgent' : 'notable')).join('&nbsp; ')}</div>` : '';
  out.push(section(E.sections.ran, chips + well(cmd.text) + note(esc(meta)) + (cmd.cut ? note(esc(cmd.cut), 4) : '')));
  plain.heading(E.sections.ran).line(kinds.map(labelOf).join(', ')).code(cmd.text).line(meta);
  if (cmd.cut) plain.line(cmd.cut);
  // The one big action sits right under what ran: on a phone it is on the first screen.
  if (opts.open) out.push(openBlock(a.chat, plain));

  const touched = touchedBy(masked(a.command, ctx.home).text, kinds);
  const where2 = opts.showWhere ? [{ label: 'Chat', value: `${a.chat.project} › ${a.chat.chat}` }] : [];
  const rows = [...where2, ...touched.map((f) => ({ ...f, mono: !/\s/.test(f.value) || f.label === 'Path' }))];
  if (rows.length > 0) {
    out.push(section(E.sections.touched, facts(rows)));
    plain.heading(E.sections.touched);
    for (const r of rows) plain.fact(r.label, r.value);
  }

  const undo = undoPlan(a.command, kinds);
  if (undo.text !== '' || undo.commands.length > 0 || undo.inspect.length > 0) {
    out.push(section(E.sections.undo, undoHtml(undo, true)));
    plain.heading(E.sections.undo).line(`${E.undoVerdict[undo.verdict]}. ${undo.text}`.trim());
    undoPlain(undo, plain);
  }

  const cost = costOf(a.command, kinds);
  if (cost) {
    out.push(section(E.sections.cost, `<div class="e-ink" style="${ty('body', 'ink')}">${esc(cost.text)}</div>`));
    plain.heading(E.sections.cost).line(cost.text);
  }

  const stated = a.why ? masked(a.why, ctx.home).text.trim() : '';
  const said = lastWords(a.chat.said, ctx.home);
  const reason = a.reasons[0] ?? '';
  const whyHtml = (stated ? quote(stated, E.stated) : `<div class="e-muted" style="${ty('body', 'muted')}">${esc(E.noReason)}</div>`)
    + (said ? `<div style="margin-top:12px;">${quote(said, E.agentSaid)}</div>` : '')
    + (reason ? note(esc(`Why ${PRODUCT_NAME} flagged it: ${reason}.`), 12) : '');
  out.push(section(E.sections.why, whyHtml));
  plain.heading(E.sections.why).line(stated ? `${E.stated}: “${stated}”` : E.noReason);
  if (said) plain.line(`${E.agentSaid}:`).code(said);
  if (reason) plain.line(`Why ${PRODUCT_NAME} flagged it: ${reason}.`);
  return out.join('');
}

/** Undo commands are numbered, labelled "on your Mac" and edged in the verdict colour; a look-only command is never shown as an undo. */
function undoHtml(undo: UndoPlan, withChip: boolean): string {
  const steps = undo.commands.map((c, i) => (undo.commands.length > 1 ? note(esc(`${i + 1}.`), 10, 'subtle') + well(c, 'margin-top:4px;', verdictTier[undo.verdict]) : well(c, 'margin-top:10px;', verdictTier[undo.verdict]))).join('');
  return (withChip ? `<div style="margin:0 0 8px;">${chip(E.undoVerdict[undo.verdict], verdictTier[undo.verdict])}</div>` : '')
    + (undo.text ? `<div class="e-ink" style="${ty('body', 'ink')}">${esc(undo.text)}</div>` : '')
    + (undo.commands.length > 0 ? note(esc(E.onMac), 10) + steps : '')
    + (undo.inspect.length > 0 ? note(esc(E.toInspect), 10) + undo.inspect.map((c) => well(c, 'margin-top:4px;')).join('') : '');
}

function undoPlain(undo: UndoPlan, plain: Plain): void {
  if (undo.commands.length > 0) { plain.line(E.onMac); undo.commands.forEach((c, i) => plain.code(undo.commands.length > 1 ? `${i + 1}. ${c}` : c)); }
  if (undo.inspect.length > 0) { plain.line(E.toInspect); for (const c of undo.inspect) plain.code(c); }
}

// ---- Risky action (alerts) --------------------------------------------------------------------------------------------------------

/** Urgent Bypass actions (each its own full story). Usually one; a burst inside the batch window shares one email. */
export function renderRiskAlert(input: readonly BypassAction[], ctx: EmailContext): RenderedEmail {
  const actions = input.map(withCommand);
  const first = actions[0]!;
  const many = actions.length > 1;
  const projects = [...new Set(actions.map((a) => a.chat.project))];
  const head = many ? `${plural(actions.length, 'risky action')} ran without asking` : headlineOf(first);
  const subject = many ? `${actions.length} risky actions ran in ${listWords(projects)}` : `${headlineOf(first)} in ${first.chat.project}`;
  const plain = new Plain();
  const cmd0 = shownCommand(first.command, ctx.home).text.replace(/\s+/g, ' ');
  const undo0 = undoPlan(first.command, first.kinds);
  const preheader = `${cmd0.length > 90 ? `${cmd0.slice(0, 89)}…` : cmd0} · ${E.undoVerdict[undo0.verdict]}${statusLine(first.chat) ? ` · ${statusLine(first.chat)}` : ''}`;

  plain.line(`${PRODUCT_NAME} ALERT · ${clock(first.ts, ctx.timeZone)}`).blank().line(head.toUpperCase());
  const body: string[] = [row(kicker(`${PRODUCT_NAME} · Risky action`, clock(first.ts, ctx.timeZone), 'urgent'), 26, 0)];
  body.push(row(title(head) + (many ? '' : where([first.chat.project, first.chat.chat])), 0, 0));
  if (!many) plain.line(`${first.chat.project} › ${first.chat.chat}`);
  const st = statusLine(first.chat);
  const cantUndo = actions.some((a) => undoPlan(a.command, a.kinds).verdict === 'no');
  const bannerRest = [many ? 'Each one is below with how to undo it.' : st ? E.statusSentence(first.chat.cli ?? 'The agent', first.chat.status ?? '', clock(ctx.now, ctx.timeZone)) : '', cantUndo ? '' : E.ifMeant].filter(Boolean).join(' ');
  // Irreversible reads louder: the banner leads with the call to act, not with how it ran.
  const lead = cantUndo ? E.actNow : E.ranBecause;
  const rest = cantUndo ? [E.ranBecause, bannerRest.replace(E.ifNotMeant, '').trim()].filter(Boolean).join(' ') : bannerRest;
  body.push(row(banner('urgent', lead, rest), 18, 0));
  plain.para(`${lead} ${rest}`.trim());

  for (const [i, a] of actions.entries()) {
    if (many) {
      body.push(row(`<div class="e-strong" style="${ty('strong', 'strong', 'font-size:17px;line-height:24px;')}">${esc(`${i + 1}. ${headlineOf(a)}`)}</div>` + where([a.chat.project, a.chat.chat]), 30, 0));
      plain.rule().line(`${i + 1}. ${headlineOf(a)}`).line(`${a.chat.project} › ${a.chat.chat}`);
    }
    body.push(actionBlocks(a, ctx, plain, { showWhere: false, open: !many, chips: many }));
  }
  if (many) body.push(openBlock(first.chat, plain));
  else if (first.chat.url) body.push(row(note(`${link(first.chat.url, `${E.open} →`)}`, 0), 26, 0));
  const why = 'Run without asking is on and you asked to be emailed about what it runs';
  plain.rule().line(E.footerWhy(why)).line(E.footerChange(E.settingsBypass));
  if (ctx.sample) plain.line(E.sample);
  return { purpose: 'alerts', tier: 'urgent', subject, preheader, text: plain.toString(), html: (doc({ title: subject, preheader, tier: 'urgent', body: body.join(''), footer: footer(ctx, why) })) };
}

// ---- Bypass activity (activity) ---------------------------------------------------------------------------------------------------

/** The notable Bypass actions of the last few minutes, grouped by chat; the first ones in full, the rest one line each. */
export function renderBypassActivity(actions: readonly BypassAction[], ctx: EmailContext): RenderedEmail {
  // Gmail clips past ~102 KB: fewer full cards until the email fits (the rest stay as one line each).
  actions = actions.map(withCommand);
  let out = activity(actions, ctx, EMAIL.fullItems);
  for (let cap = Math.floor(EMAIL.fullItems / 2); bytes(out.html) > EMAIL.maxHtmlBytes && cap >= 0; cap = cap === 0 ? -1 : Math.floor(cap / 2)) out = activity(actions, ctx, cap);
  return out;
}

const bytes = (s: string): number => new TextEncoder().encode(s).length;

function activity(actions: readonly BypassAction[], ctx: EmailContext, fullCap: number): RenderedEmail {
  const list = [...actions].sort((a, b) => b.ts - a.ts);
  const chats = new Map<string, BypassAction[]>();
  for (const a of list) chats.set(a.chat.sessionId, [...(chats.get(a.chat.sessionId) ?? []), a]);
  const projects = [...new Set(list.map((a) => a.chat.project))];
  const from = clock(list[list.length - 1]!.ts, ctx.timeZone);
  const to = clock(list[0]!.ts, ctx.timeZone);
  const span = from === to ? from : `${from}–${to}`;
  const waiting = [...chats.values()].some((xs) => xs[0]!.chat.status === 'needs_you');
  const head = `Run without asking ran ${plural(list.length, 'risky command')}`;
  const subject = `${head} in ${listWords(projects.slice(0, 3))}${projects.length > 3 ? ` and ${projects.length - 3} more` : ''}`;
  const kindCount = new Map<HeldCategory, number>();
  for (const a of list) for (const k of new Set(a.kinds)) kindCount.set(k, (kindCount.get(k) ?? 0) + 1);
  const kindsLine = [...kindCount].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${n} ${labelOf(k).toLowerCase()}`).join(' · ');
  const preheader = `${kindsLine}. ${waiting ? 'A chat needs you.' : 'Nothing needs you.'}`;
  const plain = new Plain();
  plain.line(`${PRODUCT_NAME} ACTIVITY · ${span}`).blank().line(head.toUpperCase()).line(`In ${plural(chats.size, 'chat')}, ${span}.`);
  const body: string[] = [
    row(kicker(`${PRODUCT_NAME} · Run without asking activity`, span, 'notable'), 26, 0),
    row(title(head) + `<div class="e-muted" style="${ty('lead', 'muted', 'margin-top:6px;')}">${esc(`In ${plural(chats.size, 'chat')}: ${listWords([...chats.values()].map((x) => x[0]!.chat.chat).slice(0, 3))}${chats.size > 3 ? ' and more' : ''}`)}</div>`, 0, 0),
    // A count per kind helps only when the list is long; for a few commands it repeats what follows.
    list.length > 3 ? row(`<div style="line-height:26px;">${[...kindCount].sort((a, b) => b[1] - a[1]).map(([k, n]) => chip(`${n} · ${labelOf(k)}`, 'notable')).join(' ')}</div>`, 14, 0) : '',
    row(banner(waiting ? 'notable' : 'good', waiting ? 'A chat needs you.' : 'Nothing needs you.', 'These ran without asking because the chats are in Run without asking. Each has how to undo it.'), 16, 0),
  ];
  plain.para(`${kindsLine}.`).para(`${waiting ? 'A chat needs you.' : 'Nothing needs you.'} These ran without asking because the chats are in Run without asking.`);

  let shown = 0;
  let full = 0;
  // A chat that waits for you or stopped with an error comes first (it gets the full cards); then the newest.
  const rank = (st: string | undefined): number => (st === 'needs_you' ? 0 : st === 'error' ? 1 : st === 'working' ? 2 : 3);
  const ordered = [...chats.values()].sort((x, y) => rank(x[0]!.chat.status) - rank(y[0]!.chat.status));
  for (const items of ordered) {
    const c = items[0]!.chat;
    if (shown >= EMAIL.maxItems) break;
    const status = statusLine(c);
    body.push(row(
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="e-rule" style="border-top:2px solid ${C.border};"><tr>`
      + `<td style="padding-top:16px;"><div class="e-strong" style="${ty('strong', 'strong', 'font-size:17px;line-height:24px;')}">${esc(c.chat)}</div>`
      + `<div class="e-muted" style="${ty('small', 'muted')}">${esc([c.project, c.cli, plural(items.length, 'command')].filter(Boolean).join(' · '))}</div></td>`
      + `<td align="right" valign="top" style="padding-top:18px;white-space:nowrap;">${status ? chip(status, statusTier(c.status)) : ''}</td></tr></table>`,
      30, 0));
    plain.rule().line(`${c.chat} (${c.project})${status ? ` · ${status}` : ''}`);
    // The same command run again in one chat is one entry with a count (a loop of retries is not ten stories).
    const groups: Array<{ a: BypassAction; n: number; first: number }> = [];
    for (const x of items) {
      const g = groups.find((y) => y.a.command === x.command && y.a.kinds.join() === x.kinds.join());
      if (g) { g.n++; g.first = Math.min(g.first, x.ts); } else groups.push({ a: x, n: 1, first: x.ts });
    }
    for (const { a, n, first } of groups) {
      if (shown >= EMAIL.maxItems) break;
      shown += n;
      const when = n > 1 ? `${clock(first, ctx.timeZone)}–${clock(a.ts, ctx.timeZone)} · ${n} times` : clock(a.ts, ctx.timeZone);
      const cmd = shownCommand(a.command, ctx.home);
      const kinds = [...new Set(a.kinds)];
      const undo = undoPlan(a.command, kinds);
      const stated = a.why ? masked(a.why, ctx.home).text.trim() : '';
      if (full < fullCap) {
        full++;
        const sep = groups[0]!.a === a ? '' : `class="e-rule" style="border-top:1px solid ${C.rule};padding-top:16px;"`;
        body.push(row(
          `<div ${sep}><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>`
          + `<td class="e-ink" style="${ty('strong', 'ink')}">${esc(kinds.map(labelOf).join(', '))}</td>`
          + `<td align="right" class="e-subtle" style="${ty('small', 'subtle', 'white-space:nowrap;')}">${esc(when)}</td></tr></table>`
          + `<div style="margin-top:8px;">${well(cmd.text)}</div>`
          + (cmd.hidden > 0 || cmd.cut ? note(esc([cmd.hidden > 0 ? E.hidden(cmd.hidden) : '', cmd.cut].filter(Boolean).join(' · ')), 6) : '')
          + `<div class="e-ink" style="${ty('small', 'ink', 'margin-top:10px;')}"><span class="e-subtle" style="color:${C.subtle};">Why&nbsp; </span>${esc(stated || a.reasons[0] || E.noReason)}</div>`
          + (undo.text || undo.commands.length > 0 || undo.inspect.length > 0
            ? `<div class="e-ink" style="${ty('small', 'ink', 'margin-top:6px;')}"><span class="e-subtle" style="color:${C.subtle};">Undo&nbsp; </span>${chip(E.undoVerdict[undo.verdict], verdictTier[undo.verdict])} ${esc(undo.text)}</div>`
              + undoHtml({ ...undo, text: '' }, false)
            : '') + '</div>',
          18, 0));
        plain.blank().line(`${when}  ${kinds.map(labelOf).join(', ')}`).code(cmd.text);
        if (cmd.hidden > 0) plain.line(E.hidden(cmd.hidden));
        if (cmd.cut) plain.line(cmd.cut);
        plain.line(`Why: ${stated || a.reasons[0] || E.noReason}`);
        if (undo.text || undo.commands.length > 0 || undo.inspect.length > 0) { plain.line(`Undo (${E.undoVerdict[undo.verdict]}): ${undo.text}`); undoPlain(undo, plain); }
      } else {
        const one = cmd.text.replace(/\s+/g, ' ');
        const short = one.length > 120 ? `${one.slice(0, 119)}…` : one;
        body.push(row(`<div class="e-ink" style="${ty('small', 'ink')}"><span class="e-subtle" style="color:${C.subtle};">${esc(when)}&nbsp; </span>${esc(kinds.map(labelOf).join(', '))}</div>`
          + `<div class="e-muted" style="${ty('mono', 'muted', 'font-size:12px;line-height:18px;word-break:break-word;overflow-wrap:anywhere;')}">${esc(short)}</div>`, 10, 0));
        plain.line(`${when}  ${kinds.map(labelOf).join(', ')}: ${short}`);
      }
    }
    if (c.url) { body.push(row(`<div style="${ty('small', 'ink', 'margin-top:12px;')}">${link(c.url, `${E.open} →`)}</div>`, 0, 0)); plain.line(`${E.open}: ${c.url}`); }
  }
  const rest = list.length - shown;
  if (rest > 0) {
    const more = `And ${plural(rest, 'more command')}: Diagnostics ▸ What Run without asking did lists every one.`;
    body.push(row(note(esc(more), 0, 'muted'), 22, 0));
    plain.para(more);
  }
  if (![...chats.values()].some((xs) => xs[0]!.chat.url)) { body.push(row(note(esc(E.noLink(PRODUCT_NAME)), 0, 'muted'), 22, 0)); plain.para(E.noLink(PRODUCT_NAME)); }
  const why = 'Run without asking is on and you asked to be emailed about what it runs';
  plain.rule().line(E.footerWhy(why)).line(E.footerChange(E.settingsBypass));
  if (ctx.sample) plain.line(E.sample);
  return { purpose: 'activity', tier: 'notable', subject, preheader, text: plain.toString(), html: (doc({ title: subject, preheader, tier: 'notable', body: body.join(''), footer: footer(ctx, why) })) };
}

/**
 * Splits Bypass actions by how loud they are: urgent ones get their own alert at once, the rest wait for the Activity email.
 * An action with any urgent kind is urgent.
 */
export function splitByTier<T extends { kinds: readonly HeldCategory[] }>(actions: readonly T[]): { urgent: T[]; notable: T[] } {
  return { urgent: actions.filter((a) => tierOfKinds(a.kinds) === 'urgent'), notable: actions.filter((a) => tierOfKinds(a.kinds) === 'notable') };
}

// ---- Chat finished / failed -------------------------------------------------------------------------------------------------------

export interface ChatResult {
  chat: EmailChat;
  outcome: 'finished' | 'failed' | 'waiting';
  ts: number;
  /** How long the turn ran (ms). */
  tookMs?: number | undefined;
  /** The error in the CLI's words (failed). */
  error?: string | undefined;
  /** Files the turn changed and lines added / removed. */
  changes?: { files: number; added: number; removed: number; names?: string[] | undefined } | undefined;
}

const took = (ms: number): string => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${Math.floor(ms / 3_600_000)} h ${Math.round((ms % 3_600_000) / 60_000)} min`);

/** A question or a command waits for the person. It carries no "how it ended" and no claim that nothing is waiting. */
function renderChatWaiting(r: ChatResult, ctx: EmailContext): RenderedEmail {
  const tier: EmailTier = 'notable';
  const subject = `Needs you: ${r.chat.chat} (${r.chat.project})`;
  const preheader = 'It is waiting for your answer.';
  const said = lastWords(r.chat.said, ctx.home);
  const why = 'a chat was waiting for your answer while you were away';
  const stats = [r.chat.project, r.chat.cli].filter(Boolean).join(' · ');
  const plain = new Plain();
  plain.line(`${PRODUCT_NAME} · NEEDS YOU · ${clock(r.ts, ctx.timeZone)}`).blank().line('NEEDS YOU').line(`${r.chat.project} › ${r.chat.chat}`).para(preheader);
  const body: string[] = [
    row(kicker(`${PRODUCT_NAME} · Needs you`, clock(r.ts, ctx.timeZone), tier), 26, 0),
    row(title(r.chat.chat) + `<div class="e-muted" style="${ty('body', 'muted', 'margin-top:6px;')}">${esc(stats)}</div>`, 0, 0),
    row(banner(tier, preheader, 'Open the chat to answer.'), 18, 0),
  ];
  if (said) { body.push(section('Last thing it said', quote(said))); plain.heading('Last thing it said').line(said); }
  body.push(openBlock(r.chat, plain, 'Answer it from there.'));
  plain.rule().line(E.footerWhy(why)).line(E.footerChange(E.settingsBypass));
  if (ctx.sample) plain.line(E.sample);
  return { purpose: 'alerts', tier, subject, preheader, text: plain.toString(), html: doc({ title: subject, preheader, tier, body: body.join(''), footer: footer(ctx, why) }) };
}

export function renderChatResult(r: ChatResult, ctx: EmailContext): RenderedEmail {
  if (r.outcome === 'waiting') return renderChatWaiting(r, ctx);
  const failed = r.outcome === 'failed';
  const tier: EmailTier = failed ? 'urgent' : 'good';
  const head = failed ? 'Failed' : 'Finished';
  const subject = `${head}: ${r.chat.chat} (${r.chat.project})`;
  const said = lastWords(r.chat.said, ctx.home);
  const err = r.error ? masked(r.error, ctx.home).text.trim() : '';
  const preheader = failed ? (err.split('\n')[0] ?? '').slice(0, 120) || 'The chat stopped before it finished.' : (said.split('\n').pop() ?? '').slice(0, 120) || 'The reply is ready.';
  const plain = new Plain();
  plain.line(`${PRODUCT_NAME} · ${failed ? 'CHAT FAILED' : 'CHAT FINISHED'} · ${clock(r.ts, ctx.timeZone)}`).blank().line(head.toUpperCase()).line(`${r.chat.project} › ${r.chat.chat}`);
  const stats = [r.chat.cli, r.tookMs !== undefined ? `ran ${took(r.tookMs)}` : '', r.changes ? `${plural(r.changes.files, 'file')} changed (+${r.changes.added} −${r.changes.removed})` : ''].filter(Boolean).join(' · ');
  const body: string[] = [
    row(kicker(`${PRODUCT_NAME} · ${failed ? 'Chat failed' : 'Chat finished'}`, clock(r.ts, ctx.timeZone), tier), 26, 0),
    row(title(r.chat.chat) + `<div class="e-muted" style="${ty('body', 'muted', 'margin-top:6px;')}">${esc([r.chat.project, stats].filter(Boolean).join(' · '))}</div>`, 0, 0),
    row(banner(tier, failed ? 'It stopped before it finished.' : 'The reply is ready.', failed ? 'Open the chat to see the error and try again.' : 'Nothing is waiting for you.'), 18, 0),
  ];
  plain.line(stats).para(failed ? 'It stopped before it finished. Open the chat to see the error and try again.' : 'The reply is ready. Nothing is waiting for you.');
  if (failed && err) { body.push(section('The error', well(err.slice(0, 2_000)))); plain.heading('The error').code(err.slice(0, 2_000)); }
  if (said) { body.push(section(failed ? 'Last thing it said' : 'How it ended', quote(said))); plain.heading(failed ? 'Last thing it said' : 'How it ended').line(said); }
  if (r.changes?.names?.length) {
    const names = r.changes.names.slice(0, 8);
    body.push(section('Files changed', names.map((n) => `<div class="e-ink" style="${ty('mono', 'ink', 'padding:2px 0;word-break:break-word;overflow-wrap:anywhere;')}">${esc(n)}</div>`).join('')
      + (r.changes.names.length > names.length ? note(esc(`and ${r.changes.names.length - names.length} more`), 4) : '')));
    plain.heading('Files changed');
    for (const n of names) plain.line(`  ${n}`);
  }
  body.push(openBlock(r.chat, plain, failed ? 'Retry or ask it to fix the error from there.' : ''));
  const why = failed ? 'a chat you left running stopped with an error' : 'a chat you left running finished';
  plain.rule().line(E.footerWhy(why)).line(E.footerChange(E.settingsBypass));
  if (ctx.sample) plain.line(E.sample);
  return { purpose: failed ? 'alerts' : 'activity', tier, subject, preheader, text: plain.toString(), html: (doc({ title: subject, preheader, tier, body: body.join(''), footer: footer(ctx, why) })) };
}

/**
 * IDX-957: several chats ended close together: one email, one line each (newest first), failures first. One result is a plain `renderChatResult`.
 * The kicker is the loudest outcome: any failure makes it an alert.
 */
export function renderChatDigest(results: readonly ChatResult[], ctx: EmailContext): RenderedEmail {
  if (results.length === 1) return renderChatResult(results[0]!, ctx);
  const rank = { waiting: 2, failed: 1, finished: 0 } as const;
  const list = [...results].sort((a, b) => rank[b.outcome] - rank[a.outcome] || b.ts - a.ts);
  const waiting = list.filter((r) => r.outcome === 'waiting').length;
  const failed = list.filter((r) => r.outcome === 'failed').length;
  const done = list.length - failed - waiting;
  const tier: EmailTier = failed > 0 ? 'urgent' : waiting > 0 ? 'notable' : 'good';
  const ended = failed > 0 && done > 0 ? `${plural(done, 'chat')} finished, ${failed} stopped with an error` : failed > 0 ? `${plural(failed, 'chat')} stopped with an error` : done > 0 ? `${plural(done, 'chat')} finished` : '';
  const head = [waiting > 0 ? `${plural(waiting, 'chat')} waiting for you` : '', ended].filter(Boolean).join(', ');
  const subject = head.charAt(0).toUpperCase() + head.slice(1);
  const shown = list.slice(0, EMAIL.events.digestItems);
  const rest = list.length - shown.length;
  const preheader = shown.slice(0, 3).map((r) => r.chat.chat).join(', ').slice(0, 120);
  const plain = new Plain();
  const kind = waiting > 0 ? 'Chats' : 'Chats ended';
  plain.line(`${PRODUCT_NAME} · ${kind.toUpperCase()} · ${clock(ctx.now, ctx.timeZone)}`).blank().line(head.toUpperCase());
  const body: string[] = [
    row(kicker(`${PRODUCT_NAME} · ${kind}`, clock(ctx.now, ctx.timeZone), tier), 26, 0),
    row(title(head), 0, 0),
  ];
  const lines = shown.map((r) => {
    const bad = r.outcome === 'failed';
    const waits = r.outcome === 'waiting';
    const word = bad ? 'Stopped' : waits ? 'Needs you' : 'Finished';
    const stats = [r.chat.project, r.chat.cli, r.tookMs !== undefined ? `ran ${took(r.tookMs)}` : ''].filter(Boolean).join(' · ');
    const said = bad ? '' : (lastWords(r.chat.said, ctx.home).split('\n').pop() ?? '').slice(0, 140);
    plain.blank().line(`${word.toUpperCase()}  ${r.chat.chat}`).line(`  ${stats}`);
    if (said) plain.line(`  ${said}`);
    if (r.chat.url) plain.line(`  ${E.open}: ${r.chat.url}`);
    return `<div class="e-rule" style="padding:10px 0;border-top:1px solid ${C.rule};">`
      + `<div>${chip(word, bad ? 'urgent' : waits ? 'notable' : 'good')} <span class="e-strong" style="${ty('strong', 'strong')}">${r.chat.url ? link(r.chat.url, r.chat.chat) : esc(r.chat.chat)}</span></div>`
      + `<div class="e-muted" style="${ty('small', 'muted', 'margin-top:4px;')}">${esc(stats)}</div>`
      + (said ? `<div class="e-ink" style="${ty('body', 'ink', 'margin-top:4px;')}">${esc(said)}</div>` : '') + '</div>';
  });
  body.push(row(lines.join(''), 18, 0));
  if (rest > 0) { body.push(row(note(esc(`and ${plural(rest, 'more chat')}`), 0), 8, 0)); plain.blank().line(`and ${plural(rest, 'more chat')}`); }
  const why = waiting > 0 ? 'chats you left running need you' : 'chats you left running ended';
  plain.rule().line(E.footerWhy(why)).line(E.footerChange(E.settingsBypass));
  if (ctx.sample) plain.line(E.sample);
  return { purpose: failed > 0 || waiting > 0 ? 'alerts' : 'activity', tier, subject, preheader, text: plain.toString(), html: doc({ title: subject, preheader, tier, body: body.join(''), footer: footer(ctx, why) }) };
}

// ---- Usage limit ------------------------------------------------------------------------------------------------------------------

export interface UsageLimit {
  /** The account as the person named it (Claude Max, Work Gemini, …). */
  account: string;
  /** Which window: "5-hour", "weekly". */
  window: string;
  /** Used, 0–100+. */
  percent: number;
  resetsAt?: number | undefined;
  state: 'near' | 'hit';
  /** Chats paused or at risk because of it. */
  chats?: EmailChat[] | undefined;
}

export function renderUsageLimit(u: UsageLimit, ctx: EmailContext): RenderedEmail {
  const hit = u.state === 'hit';
  const tier: EmailTier = hit ? 'urgent' : 'notable';
  const pct = Math.round(u.percent);
  const reset = u.resetsAt ? `resets ${clock(u.resetsAt, ctx.timeZone)}` : '';
  const head = hit ? `${u.account} hit its ${u.window} limit` : `${u.account} is at ${pct}% of its ${u.window} limit`;
  const subject = `Usage limit: ${u.account} ${hit ? 'reached' : `at ${pct}%`}${reset ? `, ${reset}` : ''}`;
  const preheader = hit ? `Chats on this account wait until it resets${reset ? ` (${reset})` : ''}.` : `At this pace it may run out before it resets${reset ? ` (${reset})` : ''}.`;
  const plain = new Plain();
  plain.line(`${PRODUCT_NAME} · USAGE LIMIT · ${clock(ctx.now, ctx.timeZone)}`).blank().line(head.toUpperCase()).line(preheader);
  const bar = Math.max(0, Math.min(100, pct));
  const fill = hit ? C.urgentBar : C.notableBar;
  const meter = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;"><tr>`
    + (bar > 0 ? `<td class="e-${tier}-bar" width="${bar}%" height="10" bgcolor="${fill}" style="height:10px;font-size:0;line-height:0;background-color:${fill};border-radius:5px 0 0 5px;">&nbsp;</td>` : '')
    + (bar < 100 ? `<td class="e-well" height="10" bgcolor="${C.well}" style="height:10px;font-size:0;line-height:0;background-color:${C.well};border-radius:0 5px 5px 0;">&nbsp;</td>` : '')
    + `</tr></table>`;
  const body: string[] = [
    row(kicker(`${PRODUCT_NAME} · Usage limit`, clock(ctx.now, ctx.timeZone), tier), 26, 0),
    row(title(head), 0, 0),
    row(`<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="e-strong" style="${ty('title', 'strong', 'font-size:34px;line-height:40px;')}">${esc(LIMIT_VIEW.copy.figure(pct))}</td>`
      + `<td align="right" valign="bottom" class="e-muted" style="${ty('small', 'muted')}">${esc([`${u.window} window`, reset].filter(Boolean).join(' · '))}</td></tr></table>`
      + `<div style="margin-top:8px;">${meter}</div>`, 16, 0),
    row(banner(tier, hit ? 'Chats on this account wait until it resets.' : 'It may run out before it resets.', hit ? 'Switch a chat to another account to keep going.' : 'Nothing has stopped yet.'), 18, 0),
  ];
  plain.para(`${LIMIT_VIEW.copy.figure(pct)} · ${u.window} window${reset ? ` · ${reset}` : ''}`).para(hit ? 'Chats on this account wait until it resets. Switch a chat to another account to keep going.' : 'Nothing has stopped yet.');
  if (u.chats?.length) {
    body.push(section(hit ? 'Chats waiting' : 'Chats using it now', u.chats.slice(0, 8).map((c) => `<div style="${ty('body', 'ink', 'padding:3px 0;')}">${c.url ? link(c.url, c.chat) : esc(c.chat)} <span class="e-subtle" style="color:${C.subtle};">· ${esc(c.project)}</span></div>`).join('')));
    plain.heading(hit ? 'Chats waiting' : 'Chats using it now');
    for (const c of u.chats.slice(0, 8)) plain.line(`  ${c.chat} (${c.project})${c.url ? ` ${c.url}` : ''}`);
  }
  const why = 'you asked to be told about usage limits';
  plain.rule().line(E.footerWhy(why)).line(E.footerChange(E.settingsBypass));
  if (ctx.sample) plain.line(E.sample);
  return { purpose: hit ? 'alerts' : 'activity', tier, subject, preheader, text: plain.toString(), html: (doc({ title: subject, preheader, tier, body: body.join(''), footer: footer(ctx, why) })) };
}

// ---- Release ----------------------------------------------------------------------------------------------------------------------

export interface ReleaseNote {
  version: string;
  headline: string;
  date?: number | undefined;
  new?: string[] | undefined;
  better?: string[] | undefined;
  fixed?: string[] | undefined;
  /** How to get it ("IDX updates itself; restart when it asks."). */
  get?: string | undefined;
  url?: string | undefined;
}

export function renderRelease(r: ReleaseNote, ctx: EmailContext): RenderedEmail {
  const subject = `${PRODUCT_NAME} ${r.version}: ${r.headline}`;
  const groups: Array<[string, string, string[]]> = [['New', '+', r.new ?? []], ['Better', '↑', r.better ?? []], ['Fixed', '✓', r.fixed ?? []]];
  const counts = groups.filter(([, , xs]) => xs.length > 0).map(([g, , xs]) => `${xs.length} ${g.toLowerCase()}`).join(' · ');
  const preheader = counts || r.headline;
  const plain = new Plain();
  plain.line(`${PRODUCT_NAME} ${r.version}`).blank().line(r.headline);
  const body: string[] = [
    row(kicker(`${PRODUCT_NAME} · Release ${r.version}`, r.date ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...(ctx.timeZone ? { timeZone: ctx.timeZone } : {}) }).format(r.date) : '', 'routine'), 26, 0),
    row(title(r.headline) + (counts ? `<div class="e-muted" style="${ty('lead', 'muted', 'margin-top:6px;')}">${esc(counts)}</div>` : ''), 0, 0),
  ];
  if (counts) plain.line(counts);
  for (const [g, mark, xs] of groups) {
    if (xs.length === 0) continue;
    body.push(section(g, xs.map((x) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>`
      + `<td valign="top" width="24" class="e-subtle" style="${ty('strong', 'subtle', 'width:24px;padding:4px 0;')}">${mark}</td>`
      + `<td class="e-ink" style="${ty('body', 'ink', 'padding:4px 0;')}">${esc(x)}</td></tr></table>`).join('')));
    plain.heading(g);
    for (const x of xs) plain.line(`  ${mark} ${x}`);
  }
  if (r.get) { body.push(section('Get it', `<div class="e-ink" style="${ty('body', 'ink')}">${esc(r.get)}</div>`)); plain.heading('Get it').line(r.get); }
  if (r.url) { body.push(row(button(r.url, 'See the release'), 24, 0)); plain.blank().line(`See the release: ${r.url}`); }
  const why = `you follow ${PRODUCT_NAME} releases`;
  plain.rule().line(E.footerWhy(why));
  if (ctx.sample) plain.line(E.sample);
  return { purpose: 'releases', tier: 'routine', subject, preheader, text: plain.toString(), html: (doc({ title: subject, preheader, tier: 'routine', body: body.join(''), footer: [esc(E.footerWhy(why)), ...(ctx.sample ? [esc(E.sample)] : [])] })) };
}
