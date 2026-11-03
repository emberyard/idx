import { randomUUID } from 'node:crypto';
import { CLI_BRIDGE, PRODUCT_NAME, PROTOCOL_VERSION } from '@idx/protocol/config';
import { HostSettings, type CliBridgeCallResult, type CliBridgeChange, type CliBridgeState, type LabsSnapshot } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

type Json = boolean | number | string | null | Json[] | { [k: string]: Json };
type SettingDef = (typeof CLI_BRIDGE.settings)[number];
type SettingValue = boolean | number;

export interface CliBridgeDeps {
  db: Db;
  now: () => number;
  log: (m: string, e?: unknown) => void;
  /** The Labs switch for the whole feature. */
  allowed: () => boolean;
  labs: () => LabsSnapshot;
  settings: { get(): HostSettings; set(patch: Partial<HostSettings>): HostSettings };
  projects: { list(): Array<{ id: string; name: string }> };
  sessions: { list(): Array<{ id: string; projectId: string; title: string; status: string }> };
  attention: { list(): Array<{ sessionId: string; projectId: string; kind: string; since: number }> };
  /** Spend today and this month, or null when usage is not recorded. */
  spend?: (() => { dayUsd: number; monthUsd: number } | null) | undefined;
  version: string;
  /** The exact `claude mcp add` line for this app. */
  command: () => string;
}

const fail = (error: string): CliBridgeCallResult => ({ ok: false, error });

/**
 * Ticket 831: the host's side of "Let CLIs talk to the app". One door (`call`) for the stdio server; the host enforces the Labs switch, the
 * three switches and the allow-list, so a changed or hostile server process gains nothing. Answers are built field by field from the
 * allow-list and the host's own counts, never from a settings dump, so a secret cannot ride along; a final pattern guard backs that up.
 * There is deliberately no tool that answers an approval or a question, sends a message or starts a chat.
 */
export class CliBridge {
  constructor(private readonly d: CliBridgeDeps) {}

  private switches(): { readTools: boolean; writeSettings: boolean; readChats: boolean } {
    const s = this.d.settings.get();
    return {
      readTools: s.mcpReadTools ?? CLI_BRIDGE.defaults.readTools,
      writeSettings: s.mcpWriteSettings ?? CLI_BRIDGE.defaults.writeSettings,
      readChats: s.mcpReadChats ?? CLI_BRIDGE.defaults.readChats,
    };
  }

  state(): CliBridgeState {
    const sw = this.switches();
    return {
      on: this.d.allowed(), ...sw, command: this.d.command(),
      tools: CLI_BRIDGE.tools.map((t) => ({ name: t.name, kind: t.kind, help: t.help })),
      later: [...CLI_BRIDGE.later],
      allowed: CLI_BRIDGE.settings.map((x) => ({ key: x.key, help: x.help })),
      changes: this.changes(),
    };
  }

  call(tool: string, args: Record<string, unknown>): CliBridgeCallResult {
    const C = CLI_BRIDGE.copy;
    const def = CLI_BRIDGE.tools.find((t) => t.name === tool);
    if (!def) return fail(C.unknownTool(tool.slice(0, CLI_BRIDGE.idMaxChars)));
    if (!this.d.allowed()) return fail(C.off);
    const sw = this.switches();
    if (def.kind === 'read' && !sw.readTools) return fail(C.readOff);
    try {
      const data = this.run(tool, args, sw);
      if ('error' in data && typeof data.error === 'string') return fail(data.error);
      const text = JSON.stringify(data);
      if (CLI_BRIDGE.secretPatterns.some((p) => p.test(text))) return fail(C.withheld);
      return { ok: true, data };
    } catch (err) {
      this.d.log(`cli bridge ${tool} failed`, err);
      return fail('The app could not answer that.');
    }
  }

  private run(tool: string, args: Record<string, unknown>, sw: { readChats: boolean; writeSettings: boolean }): Record<string, Json> {
    switch (tool) {
      case 'idx_about': return this.about();
      case 'idx_status': return this.status(sw.readChats);
      case 'idx_settings_list': return { settings: CLI_BRIDGE.settings.map((x) => this.describe(x)) };
      case 'idx_settings_get': {
        const def = this.def(args.key);
        return typeof def === 'string' ? { error: def } : this.describe(def);
      }
      default: return this.set(args, sw.writeSettings);
    }
  }

  private about(): Record<string, Json> {
    const sw = this.switches();
    return {
      name: PRODUCT_NAME,
      version: this.d.version,
      protocol: PROTOCOL_VERSION,
      hostStatus: 'running',
      features: this.d.labs().features.filter((f) => !f.retired && f.state !== 'off').map((f) => f.name),
      cliAccess: { readTools: sw.readTools, writeSettings: sw.writeSettings, chatTitles: sw.readChats },
      tools: CLI_BRIDGE.tools.map((t) => t.name),
    };
  }

  private status(titles: boolean): Record<string, Json> {
    const names = new Map(this.d.projects.list().map((p) => [p.id, p.name]));
    const sessions = this.d.sessions.list();
    const byId = new Map(sessions.map((s) => [s.id, s]));
    const needs = this.d.attention.list().slice(0, CLI_BRIDGE.needsYouMax).map((a) => {
      const title = byId.get(a.sessionId)?.title ?? '';
      return {
        kind: a.kind, project: names.get(a.projectId) ?? '', since: a.since,
        ...(titles && title ? { title: title.slice(0, CLI_BRIDGE.titleMaxChars) } : {}),
      };
    });
    const spend = this.d.spend?.() ?? null;
    return {
      projects: names.size,
      chats: sessions.length,
      working: sessions.filter((s) => s.status === 'working').length,
      needYou: this.d.attention.list().length,
      needYouList: needs,
      usage: spend ? { todayUsd: spend.dayUsd, monthUsd: spend.monthUsd } : null,
    };
  }

  private def(key: unknown): SettingDef | string {
    const def = typeof key === 'string' ? CLI_BRIDGE.settings.find((x) => x.key === key) : undefined;
    return def ?? CLI_BRIDGE.copy.notAllowed(typeof key === 'string' ? key.slice(0, CLI_BRIDGE.idMaxChars) : '');
  }

  private value(def: SettingDef): SettingValue {
    const v = (this.d.settings.get() as Record<string, unknown>)[def.key];
    return typeof v === 'boolean' || typeof v === 'number' ? v : def.default;
  }

  private describe(def: SettingDef): Record<string, Json> {
    const out: Record<string, Json> = { key: def.key, type: def.type, value: this.value(def), default: def.default, help: def.help };
    if (def.type === 'int') {
      const field = (HostSettings.shape as Record<string, unknown>)[def.key] as { unwrap?: () => unknown; minValue?: number | null; maxValue?: number | null };
      const inner = (typeof field.unwrap === 'function' ? field.unwrap() : field) as { minValue?: number | null; maxValue?: number | null };
      if (typeof inner.minValue === 'number' && Number.isFinite(inner.minValue)) out.min = inner.minValue;
      if (typeof inner.maxValue === 'number' && Number.isFinite(inner.maxValue)) out.max = inner.maxValue;
    }
    return out;
  }

  private set(args: Record<string, unknown>, writeOn: boolean): Record<string, Json> {
    const C = CLI_BRIDGE.copy;
    if (!writeOn) return { error: C.writeOff };
    const def = this.def(args.key);
    if (typeof def === 'string') return { error: def };
    const wanted = args.value;
    if (def.type === 'boolean' ? typeof wanted !== 'boolean' : !(typeof wanted === 'number' && Number.isInteger(wanted))) {
      return { error: C.badValue(def.key, def.type === 'boolean' ? 'it must be true or false.' : 'it must be a whole number.') };
    }
    const shape = (HostSettings.shape as Record<string, { safeParse(v: unknown): { success: boolean; error?: { issues: Array<{ message: string }> } } }>)[def.key];
    const checked = shape?.safeParse(wanted);
    if (!shape || !checked?.success) return { error: C.badValue(def.key, checked?.error?.issues[0]?.message ?? 'not a valid value.') };
    const old = this.value(def);
    this.d.settings.set({ [def.key]: wanted } as Partial<HostSettings>);
    const change: CliBridgeChange = { id: randomUUID(), at: this.d.now(), key: def.key, from: old, to: wanted as SettingValue };
    this.save([change, ...this.changes()].slice(0, CLI_BRIDGE.changesMax));
    return { key: def.key, old, new: wanted as SettingValue, changeId: change.id };
  }

  /** Puts back the value from before a CLI's change, unless something else has changed the setting since. */
  undo(id: string): CliBridgeState {
    const list = this.changes();
    const change = list.find((c) => c.id === id);
    const def = change ? CLI_BRIDGE.settings.find((x) => x.key === change.key) : undefined;
    if (!change || !def || change.undoneAt !== undefined) throw new Error(CLI_BRIDGE.copy.undoFailed);
    if (this.value(def) !== change.to) throw new Error(CLI_BRIDGE.copy.undoFailed);
    this.d.settings.set({ [def.key]: change.from } as Partial<HostSettings>);
    this.save(list.map((c) => (c.id === id ? { ...c, undoneAt: this.d.now() } : c)));
    return this.state();
  }

  private changes(): CliBridgeChange[] {
    const row = this.d.db.prepare('SELECT value FROM settings WHERE key = ?').get(CLI_BRIDGE.changesKey) as { value: string } | undefined;
    if (!row) return [];
    try {
      const v = JSON.parse(row.value) as unknown;
      return Array.isArray(v) ? v.filter((c): c is CliBridgeChange => typeof c === 'object' && c !== null && typeof (c as CliBridgeChange).id === 'string' && typeof (c as CliBridgeChange).key === 'string') : [];
    } catch {
      this.d.log('ignoring unreadable CLI change log');
      return [];
    }
  }

  private save(list: CliBridgeChange[]): void {
    this.d.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(CLI_BRIDGE.changesKey, JSON.stringify(list));
  }
}
