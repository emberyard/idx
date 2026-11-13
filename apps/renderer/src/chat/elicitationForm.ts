import { ELICITATION } from '#config';
import type { ElicitationRequest } from '../host/rpc';

/*
 * ticket 234: an MCP elicitation's `requestedSchema` as form fields. The schema is the MCP spec's restricted subset (read 15 Oct
 * 2026, modelcontextprotocol.io/specification/draft/client/elicitation): a flat object of primitives: string (minLength,
 * maxLength, format email|uri|date|date-time), number / integer (minimum, maximum), boolean, single-select enum (`enum`, or
 * `oneOf` of const + title) and multi-select (array of enum, or `anyOf` of const + title; minItems, maxItems); each may have
 * title, description and default; `required` lists the names. Anything else is shown as a plain text field, never dropped.
 */
export type FieldKind = 'text' | 'number' | 'boolean' | 'select' | 'multi';
export interface FieldOption { value: string; label: string }
export interface Field {
  name: string;
  label: string;
  description?: string | undefined;
  kind: FieldKind;
  required: boolean;
  format?: 'email' | 'uri' | 'date' | 'date-time' | undefined;
  integer?: boolean | undefined;
  min?: number | undefined;
  max?: number | undefined;
  /** text length bounds, or multi-select item count bounds */
  minLength?: number | undefined;
  maxLength?: number | undefined;
  options?: FieldOption[] | undefined;
  secret: boolean;
  initial: FieldValue;
}
export type FieldValue = string | number | boolean | string[] | undefined;
export type FormValues = Record<string, FieldValue>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const SECRET = new RegExp(ELICITATION.secretNamePattern, 'i');

function options(node: unknown): FieldOption[] | undefined {
  if (!isObj(node)) return undefined;
  const titled = (Array.isArray(node.oneOf) ? node.oneOf : Array.isArray(node.anyOf) ? node.anyOf : undefined)
    ?.filter(isObj).filter((o) => typeof o.const === 'string' || typeof o.const === 'number')
    .map((o) => ({ value: String(o.const), label: str(o.title) ?? String(o.const) }));
  if (titled && titled.length > 0) return titled;
  if (Array.isArray(node.enum)) {
    const names = Array.isArray(node.enumNames) ? node.enumNames : [];
    return node.enum.filter((v): v is string | number => typeof v === 'string' || typeof v === 'number')
      .map((v, i) => ({ value: String(v), label: typeof names[i] === 'string' ? (names[i] as string) : String(v) }));
  }
  return undefined;
}

export function parseSchema(req: Pick<ElicitationRequest, 'requestedSchema' | 'propertyOrder'>): { fields: Field[]; total: number } {
  const schema = req.requestedSchema;
  const props = isObj(schema) && isObj(schema.properties) ? schema.properties : {};
  const required = new Set(isObj(schema) && Array.isArray(schema.required) ? schema.required.filter((r): r is string => typeof r === 'string') : []);
  const names = [...(req.propertyOrder ?? []).filter((n) => n in props), ...Object.keys(props).filter((n) => !(req.propertyOrder ?? []).includes(n))];
  const fields: Field[] = names.map((name): Field => {
    const p = isObj(props[name]) ? (props[name] as Record<string, unknown>) : {};
    const label = str(p.title) ?? name;
    const base = { name, label, description: str(p.description), required: required.has(name), secret: SECRET.test(name) || SECRET.test(label) };
    if (p.type === 'array') {
      const opts = options(p.items);
      if (opts) {
        const initial = Array.isArray(p.default) ? p.default.filter((v): v is string | number => typeof v === 'string' || typeof v === 'number').map((v) => String(v)) : [];
        return { ...base, kind: 'multi', options: opts, minLength: num(p.minItems), maxLength: num(p.maxItems), initial };
      }
    }
    const opts = options(p);
    if (opts && (p.type === 'string' || p.type === undefined || p.type === 'number' || p.type === 'integer')) {
      return { ...base, kind: 'select', options: opts, initial: typeof p.default === 'string' || typeof p.default === 'number' ? String(p.default) : undefined };
    }
    if (p.type === 'boolean') return { ...base, kind: 'boolean', initial: typeof p.default === 'boolean' ? p.default : undefined };
    if (p.type === 'number' || p.type === 'integer') {
      return { ...base, kind: 'number', integer: p.type === 'integer', min: num(p.minimum), max: num(p.maximum), initial: num(p.default) };
    }
    const f = p.format === 'email' || p.format === 'uri' || p.format === 'date' || p.format === 'date-time' ? p.format : undefined;
    return { ...base, kind: 'text', format: f, minLength: num(p.minLength), maxLength: num(p.maxLength), initial: typeof p.default === 'string' ? p.default : undefined };
  });
  return { fields: fields.slice(0, ELICITATION.maxFields), total: fields.length };
}

/** Schema defaults pre-fill the form (the spec asks for it), except a secret-looking field: it always starts empty. */
export const initialValues = (fields: readonly Field[]): FormValues => Object.fromEntries(fields.map((f) => [f.name, f.secret ? undefined : f.initial]));

/** The first problem with one field's value, in plain words; undefined when it is fine. */
export function fieldError(f: Field, v: FieldValue): string | undefined {
  const empty = v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
  if (f.kind === 'boolean') return f.required && v === undefined ? ELICITATION.copy.required : undefined;
  if (empty) return f.required ? ELICITATION.copy.required : undefined;
  if (f.kind === 'number') {
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n)) return 'Enter a number.';
    if (f.integer && !Number.isInteger(n)) return 'Enter a whole number.';
    if (f.min !== undefined && n < f.min) return `Must be at least ${f.min}.`;
    if (f.max !== undefined && n > f.max) return `Must be at most ${f.max}.`;
    return undefined;
  }
  if (f.kind === 'multi') {
    const n = (v as string[]).length;
    if (f.minLength !== undefined && n < f.minLength) return `Choose at least ${f.minLength}.`;
    if (f.maxLength !== undefined && n > f.maxLength) return `Choose at most ${f.maxLength}.`;
    return undefined;
  }
  if (f.kind === 'select') return f.options?.some((o) => o.value === v) ? undefined : 'Choose one of the options.';
  const s = String(v);
  if (f.minLength !== undefined && s.length < f.minLength) return `At least ${f.minLength} characters.`;
  if (f.maxLength !== undefined && s.length > f.maxLength) return `At most ${f.maxLength} characters.`;
  if (f.format === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return 'Enter an email address.';
  if (f.format === 'uri') { try { new URL(s); } catch { return 'Enter a full web address.'; } }
  if (f.format === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(s)) return 'Use the form 2026-10-15.';
  if (f.format === 'date-time' && Number.isNaN(Date.parse(s))) return 'Enter a date and time.';
  return undefined;
}

/** What a number field stores. A half-typed "-" or "1." stays text; a finished number is a number. */
export function numberFieldValue(raw: string, valueAsNumber: number): FieldValue {
  if (raw === '') return undefined;
  return Number.isFinite(valueAsNumber) && String(valueAsNumber) === raw ? valueAsNumber : raw;
}

/** The content to send: only filled fields (an untouched optional one is left out), numbers as numbers. */
export function buildContent(fields: readonly Field[], values: FormValues): Record<string, string | number | boolean | string[]> {
  const out: Record<string, string | number | boolean | string[]> = {};
  for (const f of fields) {
    const v = values[f.name];
    if (v === undefined || v === '' || (Array.isArray(v) && v.length === 0 && !f.required)) continue;
    if (f.kind === 'number') out[f.name] = typeof v === 'number' ? v : Number(v);
    else out[f.name] = v as string | boolean | string[];
  }
  return out;
}

/** "github.com" from the URL, highlighted in the card; `unusual` when the host has non-ASCII characters or punycode. */
export function urlParts(raw: string | undefined): { ok: boolean; url: string; host: string; unusual: boolean } {
  try {
    const u = new URL(raw ?? '');
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, url: raw ?? '', host: '', unusual: false };
    return { ok: true, url: u.href, host: u.host, unusual: /xn--/i.test(u.hostname) || /[^\x00-\x7f]/.test(u.hostname) };
  } catch { return { ok: false, url: raw ?? '', host: '', unusual: false }; }
}
