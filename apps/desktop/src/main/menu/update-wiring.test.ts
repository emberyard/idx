import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Ticket 1863: the menu must read and check the same updater the windows do, or Nightly reads as a development build there.
describe('the app menu uses the Nightly-aware updater', () => {
  const src = readFileSync(join(__dirname, '../index.ts'), 'utf8');
  const menu = src.slice(src.indexOf('buildAppMenuTemplate({'), src.indexOf('menuInstalled = true;'));
  it('shows its state and checks through it', () => {
    expect(menu).toContain('update: nightlyAwareUpdater.getStatus()');
    expect(menu).toContain('checkForUpdates: checkFromMenu');
    expect(menu).not.toContain('updater.getStatus()');
  });
});
