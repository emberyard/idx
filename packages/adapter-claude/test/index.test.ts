import { describe, expect, it } from 'vitest';
import * as pkg from '../src/index.js';

describe('package exports', () => {
  it('exposes the driver, errors and session helpers', () => {
    expect(Object.keys(pkg).sort()).toEqual([
      'ClaudeDriver', 'DriverStartError', 'DriverStateError', 'TRANSCRIPT_MARK_IDS', 'UnknownPermissionError', 'UnsupportedImageError', 'claudeTitleCall', 'cliHasAccountSwitch', 'compactSummaryText',
      'listClaudeSessions', 'loadClaudeHistory', 'probeClaudeAccount', 'probeClaudeModels', 'probeClaudeUsage', 'realSessionFns', 'toModelOption', 'transcriptMark',
    ]);
  });
});
