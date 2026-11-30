#!/usr/bin/env node
// The full-tier live command for regression.sh. Kept here so a unit test can prove an empty gate list still runs.
import { pathToFileURL } from 'node:url';
import { regressionFullCommand } from './pretag-check.mjs';

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [tier, gateList] = process.argv.slice(2);
  console.log(regressionFullCommand(tier ?? '', gateList ?? ''));
}
