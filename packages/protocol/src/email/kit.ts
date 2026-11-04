/**
 * IDX-933: the email template kit. Every IDX email is made of these blocks, so all of them share one type scale, the app's colours and
 * the same header and footer. Rules the blocks keep (each learned from a real client):
 * - Tables for layout, every style inline, light colours inline: Gmail drops `<style>` in some views and ignores dark-mode CSS (it
 *   inverts by itself), so the inline light design has to stand alone. No gradients (Gmail web drops the whole style), no images.
 * - Dark mode for clients that honour it (Apple Mail, iOS Mail, Outlook.com): one class per coloured element, overridden in
 *   `prefers-color-scheme: dark` and `[data-ogsc]` / `[data-ogsb]`.
 * - Commands sit in their own block in a monospace font, wrap anywhere and are never cut by the layout, so a long press selects exactly
 *   the command. Every block also writes a plain-text twin.
 * Pure and browser-safe (Settings shows a preview from the same code).
 */
import { EMAIL_COLORS, type EmailColor, type EmailTier } from '../config-email.js';

const L = EMAIL_COLORS.light;
const D = EMAIL_COLORS.dark;
export const SANS = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`;
export const MONO = `ui-monospace,SFMono-Regular,'SF Mono',Menlo,Consolas,'Liberation Mono',monospace`;

/** The type scale (px). One place, so every email reads the same. */
export const TYPE = {
  kicker: [12, 16, 600], title: [24, 31, 700], lead: [16, 24, 400], label: [12, 16, 700], body: [15, 22, 400], strong: [15, 22, 600],
  small: [13, 19, 400], tiny: [12, 17, 400], mono: [13, 20, 400], button: [15, 20, 600],
} as const;
type Type = keyof typeof TYPE;

export const esc = (t: string): string => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** Dark overrides: class → [css property, colour token]. */
const DARK: Record<string, Array<[string, EmailColor]>> = {
  'e-page': [['background-color', 'page']],
  'e-card': [['background-color', 'card'], ['border-color', 'border']],
  'e-cardbg': [['background-color', 'card']],
  'e-ink': [['color', 'ink']], 'e-strong': [['color', 'strong']], 'e-muted': [['color', 'muted']], 'e-subtle': [['color', 'subtle']],
  'e-rule': [['border-color', 'rule']],
  'e-well': [['background-color', 'well'], ['border-color', 'wellBorder'], ['color', 'wellInk']],
  'e-btn': [['background-color', 'button']], 'e-btnink': [['color', 'buttonInk']],
  'e-link': [['color', 'link']],
  ...Object.fromEntries((['urgent', 'notable', 'good', 'routine'] as const).flatMap((t) => [
    [`e-${t}`, [['color', t]]],
    [`e-${t}-bar`, [['background-color', `${t}Bar` as EmailColor]]],
    [`e-${t}-box`, [['background-color', `${t}Surface` as EmailColor], ['border-color', `${t}Bar` as EmailColor]]],
    [`e-${t}-edge`, [['border-color', `${t}Bar` as EmailColor]]],
  ])),
};

function css(): string {
  const rule = (prefix: string, only?: 'color' | 'bg') => Object.entries(DARK).map(([cls, props]) => {
    const keep = props.filter(([p]) => only === undefined || (only === 'color' ? p === 'color' : p !== 'color'));
    return keep.length === 0 ? '' : `${prefix}.${cls}{${keep.map(([p, k]) => `${p}:${D[k]}!important`).join(';')}}`;
  }).join('');
  return [
    ':root{color-scheme:light dark;supported-color-schemes:light dark}',
    'body{margin:0;padding:0;-webkit-text-size-adjust:100%;text-size-adjust:100%}',
    'table{border-collapse:collapse}',
    'a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}',
    `.e-cmd{white-space:pre-wrap!important}`,
    `@media (prefers-color-scheme:dark){${rule('')}}`,
    rule('[data-ogsc] ', 'color'),
    rule('[data-ogsb] ', 'bg'),
    '@media only screen and (max-width:520px){',
    '.e-outer{padding:0!important}',
    '.e-card{border-radius:0!important;border-left:0!important;border-right:0!important}',
    '.e-px{padding-left:20px!important;padding-right:20px!important}',
    '.e-title{font-size:22px!important;line-height:28px!important}',
    '.e-btnwrap{width:100%!important}',
    '.e-btn a{display:block!important}',
    '.e-factl{width:92px!important}',
    '}',
  ].join('');
}

export function ty(t: Type, color: EmailColor, extra = ''): string {
  const [size, lh, weight] = TYPE[t];
  const family = t === 'mono' ? MONO : SANS;
  return `font-family:${family};font-size:${size}px;line-height:${lh}px;font-weight:${weight};color:${L[color]};${extra}`;
}

const tierInk = (t: EmailTier): EmailColor => t;
const tierBar = (t: EmailTier): EmailColor => `${t}Bar` as EmailColor;
const tierBox = (t: EmailTier): EmailColor => `${t}Surface` as EmailColor;

/** A padded row of the card. */
export function row(inner: string, top = 0, bottom = 0): string {
  return `<tr><td class="e-px" style="padding:${top}px 32px ${bottom}px 32px;">${inner}</td></tr>`;
}

export function text(t: Type, color: EmailColor, body: string, extra = ''): string {
  return `<div class="e-${color}" style="${ty(t, color, extra)}">${body}</div>`;
}

/** The small capital line above the title: product · what this email is, and the time on the right. */
export function kicker(left: string, right: string, tier: EmailTier): string {
  const lc = tier === 'routine' ? 'muted' : tierInk(tier);
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>`
    + `<td class="e-${lc}" style="${ty('kicker', lc, 'letter-spacing:0.06em;text-transform:uppercase;')}">${esc(left)}</td>`
    + `<td align="right" class="e-subtle" style="${ty('kicker', 'subtle', 'white-space:nowrap;')}">${esc(right)}</td></tr></table>`;
}

export function title(t: string): string {
  return `<h1 class="e-strong e-title" style="${ty('title', 'strong', 'margin:10px 0 0;letter-spacing:-0.01em;')}">${esc(t)}</h1>`;
}

/** Where it happened: project › chat · CLI (one line, wraps on a phone). */
export function where(parts: readonly string[]): string {
  const sep = `<span class="e-subtle" style="color:${L.subtle};">&nbsp;›&nbsp;</span>`;
  return `<div class="e-muted" style="${ty('body', 'muted', 'margin-top:6px;')}">${parts.filter(Boolean).map(esc).join(sep)}</div>`;
}

/** A tinted strip with the tier's bar on the left: the one line that says how worried to be. */
export function banner(tier: EmailTier, lead: string, rest = ''): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>`
    + `<td class="e-${tier}-box" style="background-color:${L[tierBox(tier)]};border-left:4px solid ${L[tierBar(tier)]};border-radius:6px;padding:12px 14px;">`
    + `<span class="e-${tier}" style="${ty('strong', tierInk(tier))}">${esc(lead)}</span>`
    + (rest ? `<span class="e-ink" style="${ty('body', 'ink')}"> ${esc(rest)}</span>` : '')
    + `</td></tr></table>`;
}

/** A section label in small capitals, with a hairline above it. */
export function section(label: string, inner: string, top = 26): string {
  return row(
    `<div class="e-rule" style="border-top:1px solid ${L.rule};padding-top:18px;">`
    + `<div class="e-subtle" style="${ty('label', 'subtle', 'letter-spacing:0.07em;text-transform:uppercase;margin:0 0 10px;')}">${esc(label)}</div>${inner}</div>`,
    top, 0,
  );
}

/** A command or other exact text: its own selectable block, monospace, wraps anywhere, nothing cut. */
export function well(code: string, extra = '', fix?: EmailTier): string {
  // A command that undoes something: the card's colour with a border in the verdict's colour, so it never reads as what ran.
  const look = fix
    ? `background-color:${L.card};border:1px solid ${L[tierBar(fix)]};border-left:4px solid ${L[tierBar(fix)]};`
    : `background-color:${L.well};border:1px solid ${L.wellBorder};`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;${extra}"><tr>`
    + `<td class="${fix ? `e-cardbg e-ink e-${fix}-edge` : 'e-well'} e-cmd" style="${ty('mono', 'wellInk', `${look}border-radius:8px;padding:12px 14px;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;-webkit-user-select:all;user-select:all;`)}">`
    + `${esc(code).replace(/\n/g, '<br>')}</td></tr></table>`;
}

/** A quiet line under a block (meta, hints). */
export function note(body: string, top = 8, color: EmailColor = 'subtle'): string {
  return `<div class="e-${color}" style="${ty('small', color, `margin-top:${top}px;`)}">${body}</div>`;
}

/** Label / value rows (What it touched). Values are plain text, monospace when they are paths or names. */
export function facts(rows: ReadonlyArray<{ label: string; value: string; mono?: boolean }>): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;">`
    + rows.map((r) => `<tr><td class="e-subtle e-factl" valign="top" width="128" style="${ty('small', 'subtle', 'width:128px;padding:4px 12px 4px 0;')}">${esc(r.label)}</td>`
      + `<td class="e-ink" valign="top" style="${ty(r.mono ? 'mono' : 'body', 'ink', 'padding:3px 0;word-break:break-word;overflow-wrap:anywhere;')}">${esc(r.value)}</td></tr>`).join('')
    + `</table>`;
}

/** A small pill: a verdict or a kind. */
export function chip(label: string, tier: EmailTier): string {
  return `<span class="e-${tier}-box e-${tier}" style="${ty('tiny', tierInk(tier), `font-weight:700;display:inline-block;background-color:${L[tierBox(tier)]};border:1px solid ${L[tierBar(tier)]};border-radius:999px;padding:2px 9px;white-space:nowrap;`)}">${esc(label)}</span>`;
}

/** The main action: a solid button that survives Outlook (table cell colour) and Gmail (no gradient). Full width on a phone. */
export function button(href: string, label: string): string {
  return `<table role="presentation" class="e-btnwrap" cellpadding="0" cellspacing="0"><tr>`
    + `<td class="e-btn" align="center" bgcolor="${L.button}" style="background-color:${L.button};border-radius:8px;">`
    + `<a class="e-btnink" href="${esc(href)}" style="${ty('button', 'buttonInk', 'display:inline-block;padding:13px 22px;text-decoration:none;border-radius:8px;')}">${esc(label)}</a>`
    + `</td></tr></table>`;
}

export function link(href: string, label: string): string {
  return `<a class="e-link" href="${esc(href)}" style="color:${L.link};text-decoration:underline;">${esc(label)}</a>`;
}

/** The agent's own words, set off by a rule on the left. */
export function quote(body: string, label?: string): string {
  return (label ? `<div class="e-subtle" style="${ty('small', 'subtle', 'margin:0 0 4px;')}">${esc(label)}</div>` : '')
    + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td class="e-rule e-ink" style="${ty('body', 'ink', `border-left:3px solid ${L.border};padding:2px 0 2px 12px;`)}">${esc(body).replace(/\n/g, '<br>')}</td></tr></table>`;
}

export interface Doc { title: string; preheader: string; tier: EmailTier; body: string; footer: readonly string[] }

/** The whole document: hidden preheader, page, card with the tier's top bar, body rows, footer. */
export function doc(d: Doc): string {
  const pre = `${esc(d.preheader)}${'&#8199;&#847;&zwnj;&nbsp;'.repeat(30)}`;
  const footer = d.footer.filter(Boolean).map((f) => `<div class="e-subtle" style="${ty('tiny', 'subtle', 'margin-top:4px;')}">${f}</div>`).join('');
  return `<!doctype html>\n<html lang="en"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting">`
    + `<meta name="format-detection" content="telephone=no,date=no,address=no,email=no,url=no">`
    + `<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">`
    + `<title>${esc(d.title)}</title><style>${css()}</style></head>`
    + `<body class="e-page" style="margin:0;padding:0;background-color:${L.page};">`
    + `<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;">${pre}</div>`
    + `<table role="presentation" class="e-page" width="100%" cellpadding="0" cellspacing="0" bgcolor="${L.page}" style="background-color:${L.page};"><tr>`
    + `<td align="center" class="e-outer" style="padding:24px 12px;">`
    + `<!--[if mso]><table role="presentation" width="640" cellpadding="0" cellspacing="0"><tr><td><![endif]-->`
    + `<table role="presentation" class="e-card" width="100%" cellpadding="0" cellspacing="0" bgcolor="${L.card}" style="max-width:640px;background-color:${L.card};border:1px solid ${L.border};border-radius:12px;">`
    + `<tr><td class="e-${d.tier}-bar" height="4" bgcolor="${L[tierBar(d.tier)]}" style="height:4px;line-height:4px;font-size:0;background-color:${L[tierBar(d.tier)]};border-radius:12px 12px 0 0;">&nbsp;</td></tr>`
    + d.body
    + row(`<div class="e-rule" style="border-top:1px solid ${L.rule};padding-top:16px;">${footer}</div>`, 28, 28)
    + `</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>`;
}

/** The plain-text twin, built block by block next to the HTML. */
export class Plain {
  readonly #lines: string[] = [];
  heading(t: string): this { this.#gap(); this.#lines.push(t.toUpperCase()); return this; }
  line(t: string): this { if (t !== '') this.#lines.push(t); return this; }
  para(t: string): this { if (t !== '') { this.#gap(); this.#lines.push(t); } return this; }
  code(t: string): this { this.#lines.push(...t.split('\n').map((l) => `    ${l}`)); return this; }
  fact(label: string, value: string): this { this.#lines.push(`  ${label}: ${value}`); return this; }
  rule(): this { this.#gap(); this.#lines.push('—'.repeat(24)); return this; }
  blank(): this { this.#gap(); return this; }
  #gap(): void { if (this.#lines.length > 0 && this.#lines[this.#lines.length - 1] !== '') this.#lines.push(''); }
  toString(): string { return `${this.#lines.join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`; }
}
