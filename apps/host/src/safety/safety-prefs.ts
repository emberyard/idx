import { PERMISSION_MODE_IDS, SAFETY_PREFS, TRUST_LEVEL_IDS, type PermissionModeId, type TrustLevelId } from '@idx/protocol/config';
import type { SafetyPrefsLegacy, SafetyPatchInput, SafetyPrefsSnapshot } from '@idx/protocol/schemas';
import type { Db } from '../db/database.js';

type Kind = (typeof SAFETY_PREFS.kinds)[number];
const isTrust = (v: string): v is TrustLevelId => (TRUST_LEVEL_IDS as readonly string[]).includes(v);
const isMode = (v: string): v is PermissionModeId => (PERMISSION_MODE_IDS as readonly string[]).includes(v);

/**
 * IDX-412 (audit S6): the safety prefs (a project's Trust level, Always use Bypass, the Bypass confirmations, the default
 * mode) in the `safety_prefs` table (migration v26). One row per fact, written key by key, so two windows that change
 * different projects never undo each other. A row that does not read back as a known value is ignored (the safer answer:
 * "ask again"). Callers validate with the protocol schemas; this class checks again because the table is the last stop.
 */
export class SafetyPrefsService {
  constructor(private readonly deps: { db: Db; now: () => number; changed?: ((s: SafetyPrefsSnapshot) => void) | undefined }) {}

  get(): SafetyPrefsSnapshot {
    const rows = this.deps.db.prepare('SELECT kind, subject, value FROM safety_prefs').all() as Array<{ kind: Kind; subject: string; value: string }>;
    const out: SafetyPrefsSnapshot = { trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, alwaysBypassIntroduced: false, defaultMode: null, imported: false };
    for (const r of rows) {
      if (r.kind === 'trust' && r.subject !== '' && isTrust(r.value)) out.trustByProject[r.subject] = r.value;
      else if (r.kind === 'bypassConfirmed' && r.subject !== '' && r.value === '1') out.bypassConfirmed[r.subject] = true;
      else if (r.kind === 'alwaysBypass') out.alwaysBypass = r.value === '1';
      else if (r.kind === 'alwaysBypassIntroduced') out.alwaysBypassIntroduced = r.value === '1';
      else if (r.kind === 'defaultMode' && isMode(r.value)) out.defaultMode = r.value;
      else if (r.kind === 'imported') out.imported = r.value === '1';
    }
    return out;
  }

  /** Key-by-key change: a `null` / `false` map entry and a `null` defaultMode remove the row; a missing field is untouched. */
  set(patch: SafetyPatchInput): SafetyPrefsSnapshot {
    this.deps.db.transaction(() => this.apply(patch, true))();
    return this.finish();
  }

  /** One time: an older build's localStorage values. Rows the host already has win; afterwards this changes nothing. */
  import(legacy: SafetyPrefsLegacy): SafetyPrefsSnapshot {
    if (this.get().imported) return this.get();
    this.deps.db.transaction(() => {
      this.apply({
        ...(legacy.trustByProject ? { trustByProject: legacy.trustByProject } : {}),
        ...(legacy.bypassConfirmed ? { bypassConfirmed: legacy.bypassConfirmed } : {}),
        ...(legacy.alwaysBypass === true ? { alwaysBypass: true } : {}),
        ...(legacy.alwaysBypassIntroduced === true ? { alwaysBypassIntroduced: true } : {}),
        ...(legacy.defaultMode ? { defaultMode: legacy.defaultMode } : {}),
      }, false);
      this.put('imported', '', '1', true);
    })();
    return this.finish();
  }

  private finish(): SafetyPrefsSnapshot {
    const snap = this.get();
    this.deps.changed?.(snap);
    return snap;
  }

  private put(kind: Kind, subject: string, value: string, overwrite: boolean): void {
    this.deps.db.prepare(`INSERT ${overwrite ? 'OR REPLACE' : 'OR IGNORE'} INTO safety_prefs (kind, subject, value, updated_at) VALUES (?, ?, ?, ?)`).run(kind, subject, value, this.deps.now());
  }
  private drop(kind: Kind, subject = ''): void { this.deps.db.prepare('DELETE FROM safety_prefs WHERE kind = ? AND subject = ?').run(kind, subject); }

  private apply(p: SafetyPatchInput, overwrite: boolean): void {
    for (const [id, level] of Object.entries(p.trustByProject ?? {})) {
      if (id === '' || id.length > SAFETY_PREFS.idMaxChars) continue;
      if (level === null) this.drop('trust', id); else if (isTrust(level)) this.put('trust', id, level, overwrite);
    }
    for (const [id, on] of Object.entries(p.bypassConfirmed ?? {})) {
      if (id === '' || id.length > SAFETY_PREFS.idMaxChars) continue;
      if (on) this.put('bypassConfirmed', id, '1', overwrite); else this.drop('bypassConfirmed', id);
    }
    for (const kind of ['alwaysBypass', 'alwaysBypassIntroduced'] as const) {
      const v = p[kind];
      if (v === undefined) continue;
      if (v) this.put(kind, '', '1', overwrite); else this.drop(kind);
    }
    if (p.defaultMode === null) this.drop('defaultMode');
    else if (p.defaultMode !== undefined && isMode(p.defaultMode)) this.put('defaultMode', '', p.defaultMode, overwrite);
  }
}
