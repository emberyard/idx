import { describe, expect, it } from 'vitest';
import * as pkg from '../src/index.js';

describe('package exports', () => {
  it('exposes the driver, errors and session helpers', () => {
    expect(Object.keys(pkg).sort()).toEqual([
      'ClaudeDriver', 'DriverStartError', 'DriverStateError', 'TRANSCRIPT_MARK_IDS', 'UnknownPermissionError', 'UnsupportedImageError', 'aggregateChanges', 'appendedRows', 'cancelTranscriptReads', 'changeFor', 'claudeTitleCall', 'cliHasAccountSwitch', 'compactSummaryText', 'isFileTool', 'latestCompactSummary',
      'listClaudeSessions', 'loadClaudeHistory', 'probeClaudeAccount', 'probeClaudeModels', 'probeClaudeUsage', 'realSessionFns', 'scopedSessionFns', 'seenPrompt', 'toModelOption', 'transcriptMark', 'transcriptPrompts',
    ]);
  });
});
