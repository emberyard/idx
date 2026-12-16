import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CONTROL_GROUPS, CONTROL_SETTINGS, PERSON_ONLY, SCOPED_REFUSED_TOOLS, controlChatState } from '../src/config-control.js';
import { CONTROL_TOOLS } from '../src/control-tools.js';
import { MASTER_CHAT } from '../src/config-master.js';
import { HostSettings } from '../src/schemas/entities.js';

type Schema = { type?: string | string[]; maxLength?: number; maxItems?: number; properties?: Record<string, Schema>; items?: Schema; anyOf?: Schema[]; additionalProperties?: Schema | boolean; enum?: unknown[]; format?: string; pattern?: string };

/** Every string and list a CLI can send has a ceiling (the free-form setting `value` is capped by the host instead). */
function unbounded(s: Schema, path: string, out: string[]): void {
  const types = Array.isArray(s.type) ? s.type : s.type ? [s.type] : [];
  if (types.includes('string') && s.maxLength === undefined && !s.enum && !s.format && !s.pattern) out.push(path);
  if (types.includes('array') && s.maxItems === undefined) out.push(path);
  for (const [k, v] of Object.entries(s.properties ?? {})) unbounded(v, `${path}.${k}`, out);
  if (s.items) unbounded(s.items, `${path}[]`, out);
  for (const v of s.anyOf ?? []) unbounded(v, path, out);
  if (s.additionalProperties && typeof s.additionalProperties === 'object') unbounded(s.additionalProperties, `${path}{}`, out);
}

describe('IDX-1587 coordinator tools', () => {
  it('are real tools, and never include a destructive or settings tool', () => {
    const names = CONTROL_TOOLS.map((t) => t.name);
    for (const n of MASTER_CHAT.toolNames) expect(names, n).toContain(n);
    for (const n of ['idx_chat_archive', 'idx_chat_rename', 'idx_chat_set', 'idx_chat_interrupt', 'idx_job_stop', 'idx_chat_open', 'idx_settings_set', 'idx_alerts_set', 'idx_approval_answer', 'idx_undo']) expect(MASTER_CHAT.toolNames, n).not.toContain(n);
    for (const n of MASTER_CHAT.toolNames) expect(['chatText', 'dangerous', 'settings']).not.toContain(CONTROL_TOOLS.find((t) => t.name === n)!.group);
  });
});

describe('IDX-932 control catalogue (contract)', () => {
  it('every host setting has exactly one row: a new setting must be classified before a CLI can see it', () => {
    expect(Object.keys(CONTROL_SETTINGS).sort()).toEqual(Object.keys(HostSettings.shape).sort());
  });

  it('the switches themselves are settings no CLI can read or write', () => {
    for (const g of Object.values(CONTROL_GROUPS)) {
      expect(Object.keys(HostSettings.shape), g.setting).toContain(g.setting);
      expect(CONTROL_SETTINGS[g.setting]?.access, g.setting).toBe('hidden');
    }
    for (const [k, row] of Object.entries(CONTROL_SETTINGS)) if (/^mcp/.test(k)) expect(row.access, k).toBe('hidden');
  });

  it('IDX-1747: every setting declares its class; a person-only row names its reason; nothing is left in the old "dangerous" middle', () => {
    for (const [k, row] of Object.entries(CONTROL_SETTINGS)) {
      expect(['change', 'person', 'hidden'], k).toContain(row.access);
      if (row.access === 'person') expect(Object.keys(PERSON_ONLY.why), k).toContain(row.why);
      else expect(row.why, k).toBeUndefined();
      if (row.access !== 'hidden') expect(row.help, k).not.toBe('');
    }
  });

  it('IDX-1747: what a chat can never change: approvals, trust, Run without asking, program paths, email keys and senders, rules sent to every chat, recording, needs-you alerts, wider access', () => {
    for (const [k, row] of Object.entries(CONTROL_SETTINGS)) {
      if (row.access === 'hidden') continue;
      if (/Path$|^approval|^autonomous|^agentsControl|^workingRules|^layeredDefaults|^intelFilesEnabled|^quietFiles|^bypassNotice|^emailDomain$|^emailSenders$|^usageTracking$|^read[A-Z][a-z]+Usage$|^notifyAttention$|^notifyKind(Approval|Question|Failure|Worker)$|^notifyQuiet|^shellMode$|^projectMemory$|^spendAlerts$|^notify|^email|^trackerBaseUrl$/.test(k)) {
        expect(row.access, k).toBe('person');
      }
    }
    // Every alert channel (notify*, email*) is the person's, including any added later.
    for (const k of Object.keys(HostSettings.shape).filter((x) => /^(notify|email)/.test(x))) expect(CONTROL_SETTINGS[k]?.access, k).toBe('person');
    // The ticket address leaves the Mac: only empty or https is stored.
    const tracker = (HostSettings.shape as Record<string, z.ZodType>).trackerBaseUrl!;
    expect(tracker.safeParse('https://t.example/browse/{key}').success).toBe(true);
    expect(tracker.safeParse('').success).toBe(true);
    for (const bad of ['http://t.example/{key}', 'javascript:alert(1)', 'nope']) expect(tracker.safeParse(bad).success, bad).toBe(false);
    // Approving and phone alerts stay refused for a chat's tool server; settings and Undo are held by the class instead.
    expect([...SCOPED_REFUSED_TOOLS].sort()).toEqual(['idx_alerts_set', 'idx_approval_answer']);
  });

  it('every default that is not "built-in" is a valid value of its setting', () => {
    for (const [k, row] of Object.entries(CONTROL_SETTINGS)) {
      if (row.default === null) continue;
      const shape = (HostSettings.shape as Record<string, z.ZodType>)[k]!;
      expect(shape.safeParse(row.default).success, `${k}=${JSON.stringify(row.default)}`).toBe(true);
    }
  });

  it('tools: unique idx_ names, a title and plain help, a known group, reads only in Read, strict inputs', () => {
    const names = CONTROL_TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
    for (const t of CONTROL_TOOLS) {
      expect(t.name).toMatch(/^idx_[a-z_]+$/);
      expect(t.name.length).toBeLessThanOrEqual(64);
      expect(t.title.length, t.name).toBeGreaterThan(3);
      expect(t.help.length, t.name).toBeGreaterThan(20);
      expect(t.help.length, t.name).toBeLessThanOrEqual(400);
      expect(Object.keys(CONTROL_GROUPS)).toContain(t.group);
      expect(t.effect === 'read', t.name).toBe(t.group === 'read');
      expect(t.input.safeParse({ __unknown: 1 }).success, `${t.name} must refuse unknown fields`).toBe(false);
    }
    expect(CONTROL_TOOLS.filter((t) => t.effect === 'dangerous').map((t) => t.group)).toEqual(CONTROL_TOOLS.filter((t) => t.effect === 'dangerous').map(() => 'dangerous'));
  });

  it('every string and list in every input has a ceiling', () => {
    const out: string[] = [];
    for (const t of CONTROL_TOOLS) unbounded(z.toJSONSchema(t.input, { io: 'input', unrepresentable: 'any' }) as Schema, t.name, out);
    expect(out).toEqual([]);
  });

  it('the shared chat state: needs you wins, then working, then stopped, else idle', () => {
    expect(controlChatState('working', true)).toBe('needs_you');
    expect(controlChatState('needs_you', false)).toBe('needs_you');
    expect(controlChatState('working', false)).toBe('working');
    expect(controlChatState('error', false)).toBe('stopped');
    expect(controlChatState('done', false)).toBe('idle');
    expect(controlChatState('idle', false)).toBe('idle');
  });

  it('the published tool list and schemas change only on purpose (snapshot)', async () => {
    const published = CONTROL_TOOLS.map((t) => ({ name: t.name, group: t.group, effect: t.effect, idempotent: t.idempotent, input: z.toJSONSchema(t.input, { io: 'input', unrepresentable: 'any' }) }));
    await expect(JSON.stringify(published, null, 2)).toMatchFileSnapshot('./__snapshots__/control-tools.json');
  });
});

describe('IDX-1271 phase 2: tool schemas every agent can take', () => {
  it('no tool input schema refers to itself ($ref/$defs): Gemini refuses a chat whose tool schema has a ref loop', () => {
    for (const t of CONTROL_TOOLS) expect(JSON.stringify(z.toJSONSchema(t.input, { io: 'input', unrepresentable: 'any' })), t.name).not.toMatch(/\$ref|\$defs/);
  });
});
