import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { MODELS } from '@idx/protocol/config';
import type { ModelOption } from '@idx/protocol/driver';
import { ModelInfo } from '@idx/protocol/schemas';

const CacheFile = z.object({ savedAt: z.number(), models: z.array(ModelInfo), cliVersion: z.string().optional() });

/** Contract `ModelOption` → protocol `ModelInfo`, keeping only what the picker needs. */
export function toModelInfo(m: ModelOption): ModelInfo {
  return {
    value: m.value,
    displayName: m.displayName,
    ...(m.description ? { description: m.description } : {}),
    ...(m.resolvedModel ? { resolvedModel: m.resolvedModel } : {}),
    ...(m.value === MODELS.defaultAlias ? { isDefault: true } : {}),
    // IDX-310: what the CLI says the model can do; without these the Thinking effort chip and Fast mode never appear.
    ...(m.supportsEffort === undefined ? {} : { supportsEffort: m.supportsEffort }),
    ...(m.effortLevels === undefined ? {} : { effortLevels: m.effortLevels }),
    ...(m.supportsFastMode === undefined ? {} : { supportsFastMode: m.supportsFastMode }),
    ...(m.cliDefault === true ? { cliDefault: true } : {}),
  };
}

/**
 * The last model list any Claude driver reported, kept in the data dir so the picker and the
 * sidebar can name models before a session is live. CLI order is preserved. Never seeded:
 * an empty cache means "never seen a list", and the UI says so instead of guessing.
 */
export class ModelCache {
  constructor(private readonly file: string, private readonly now: () => number = Date.now) {}

  read(): ModelInfo[] {
    try {
      return CacheFile.parse(JSON.parse(readFileSync(this.file, 'utf8'))).models;
    } catch {
      return [];
    }
  }

  /** ticket 1864: the CLI version the list was read with, when known. */
  version(): string | undefined {
    try {
      return CacheFile.parse(JSON.parse(readFileSync(this.file, 'utf8'))).cliVersion;
    } catch {
      return undefined;
    }
  }

  /** How old the cached list is; `Infinity` when there is none. */
  ageMs(): number {
    try {
      const c = CacheFile.parse(JSON.parse(readFileSync(this.file, 'utf8')));
      return c.models.length > 0 ? Math.max(0, this.now() - c.savedAt) : Infinity;
    } catch {
      return Infinity;
    }
  }

  /** An empty list never replaces a good cache (a driver that failed to answer is not news). */
  write(models: readonly ModelInfo[], cliVersion?: string): void {
    if (models.length === 0) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    const version = cliVersion ?? this.version();
    writeFileSync(tmp, JSON.stringify({ savedAt: this.now(), models, ...(version ? { cliVersion: version } : {}) }));
    renameSync(tmp, this.file);
  }
}
