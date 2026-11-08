#!/usr/bin/env node
// IDX-1113: what a dev -> main promotion proves in CI, without the live regression and without publishing.
// The live regression stays on the release (scripts/release/regression.sh), where a tag already exists.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function promotionCommand(version) {
  return `scripts/release/regression.sh ${version} --tier gate --no-promote`;
}

export function runPromotionChecks(run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit' }).status ?? 1) {
  const steps = [
    ['node', ['scripts/release-notes.ts', '--check']],
    ['node', ['scripts/check-readme-version.mjs']],
    ['node', ['scripts/check-personal-strings.mjs']],
  ];
  for (const [cmd, args] of steps) {
    const code = run(cmd, args);
    if (code !== 0) return code;
  }
  const version = JSON.parse(readFileSync('apps/desktop/package.json', 'utf8')).version;
  process.stdout.write(`promotion checks passed\n`);
  process.stdout.write(`live regression is not run here. Before the tag: ${promotionCommand(version)}\n`);
  return 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) process.exit(runPromotionChecks());
