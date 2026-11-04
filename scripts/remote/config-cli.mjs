#!/usr/bin/env node
// IDX-868: `pnpm remote:config` prints the settings in force (defaults table + your overrides, the key command shown only as its
// program name). `pnpm remote:config --reset` moves your override file aside (kept as .bak-<time>) so the defaults table applies again.
import { existsSync, renameSync } from 'node:fs';
import { DEFAULTS, configPath, loadConfig } from './config.mjs';

const file = configPath();
if (process.argv.includes('--reset')) {
  if (!existsSync(file)) console.log(`No override file at ${file}; already on the defaults.`);
  else {
    const bak = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    renameSync(file, bak);
    console.log(`Overrides moved to ${bak}. The defaults table now applies. Note: if your API key came from keyCommand, set it again (or export DAYTONA_API_KEY).`);
  }
} else {
  const cfg = loadConfig();
  const shown = { ...cfg, keyCommand: cfg.keyCommand.length ? `[${cfg.keyCommand.length} args, program ${cfg.keyCommand.find((a) => !a.includes('=') && !a.endsWith('/env')) ?? cfg.keyCommand[0]}]` : '(none: uses DAYTONA_API_KEY)' };
  console.log(`settings file: ${file} (${cfg.userConfig ? 'present' : 'none, defaults only'})`);
  for (const k of Object.keys(DEFAULTS)) {
    const changed = JSON.stringify(cfg[k]) !== JSON.stringify(DEFAULTS[k]);
    console.log(`${changed ? '*' : ' '} ${k.padEnd(20)} ${typeof shown[k] === 'string' ? shown[k] : JSON.stringify(shown[k])}`);
  }
  console.log(`  ${'ledgerPath(resolved)'.padEnd(20)} ${cfg.ledgerPath}\n  ${'runsDir(resolved)'.padEnd(20)} ${cfg.runsDir}\n(* = changed from the default)`);
}
