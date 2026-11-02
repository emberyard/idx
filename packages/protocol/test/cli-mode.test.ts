import { describe, expect, it } from 'vitest';
import { geminiReportedMode, modeFromCliSurface } from '../src/config.js';

describe('ticket 178: CLI mode text', () => {
  it('maps the four Gemini mode ids and ignores anything else', () => {
    expect(geminiReportedMode('default')).toBe('ask');
    expect(geminiReportedMode('autoEdit')).toBe('accept-edits');
    expect(geminiReportedMode('plan')).toBe('plan');
    expect(geminiReportedMode('yolo')).toBe('bypass');
    expect(geminiReportedMode('always-allow')).toBeNull();
  });

  it('reads the last reported mode, a status line, or an open bypass question', () => {
    expect(modeFromCliSurface('[MODE_UPDATE] plan\n[MODE_UPDATE] yolo\n')).toEqual({ bypassPrompt: false, mode: 'bypass' });
    expect(modeFromCliSurface('status: YOLO mode')).toEqual({ bypassPrompt: false, mode: 'bypass' });
    expect(modeFromCliSurface('Accepting edits')).toEqual({ bypassPrompt: false, mode: 'accept-edits' });
    expect(modeFromCliSurface('Plan mode')).toEqual({ bypassPrompt: false, mode: 'plan' });
    expect(modeFromCliSurface('nothing here')).toEqual({ bypassPrompt: false, mode: null });
    expect(modeFromCliSurface('Bypass Permissions mode\nYes, I accept\nNo, exit')).toEqual({ bypassPrompt: true, mode: null });
  });
});
