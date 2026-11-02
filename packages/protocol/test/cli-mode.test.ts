import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { geminiReportedMode, modeFromCliSurface } from '../src/config.js';

const screens = Object.fromEntries(readFileSync(new URL('./fixtures/gemini-0.65.0-tui.txt', import.meta.url), 'utf8')
  .split(/^=== (\w+) ===$/m).slice(1).reduce<string[][]>((rows, part, i, all) => (i % 2 === 0 ? rows.concat([[part, all[i + 1] ?? '']]) : rows), [])
  .map(([name, body]) => [name, body!.trim()]));

describe('ticket 178: CLI mode text', () => {
  it('maps the four Gemini mode ids and ignores anything else', () => {
    expect(geminiReportedMode('default')).toBe('ask');
    expect(geminiReportedMode('autoEdit')).toBe('accept-edits');
    expect(geminiReportedMode('plan')).toBe('plan');
    expect(geminiReportedMode('yolo')).toBe('bypass');
    expect(geminiReportedMode('always-allow')).toBeNull();
  });

  it('reads the last reported mode, a status line, or an open bypass question', () => {
    expect(modeFromCliSurface('[MODE_UPDATE] plan\n[MODE_UPDATE] yolo\n')).toEqual({ bypassPrompt: false, mode: 'bypass', allows: [] });
    expect(modeFromCliSurface('status: YOLO mode')).toEqual({ bypassPrompt: false, mode: 'bypass', allows: [] });
    expect(modeFromCliSurface('Accepting edits')).toEqual({ bypassPrompt: false, mode: 'accept-edits', allows: [] });
    expect(modeFromCliSurface('Plan mode')).toEqual({ bypassPrompt: false, mode: 'plan', allows: [] });
    expect(modeFromCliSurface('nothing here')).toEqual({ bypassPrompt: false, mode: null, allows: [] });
    expect(modeFromCliSurface('Bypass Permissions mode\nYes, I accept\nNo, exit')).toEqual({ bypassPrompt: true, mode: null, allows: [] });
  });

  it('reads the Gemini 0.65.0 screens: footer mode, an open Always allow choice, and the policies list', () => {
    expect(modeFromCliSurface(screens.yolo!)).toEqual({ bypassPrompt: false, mode: 'bypass', allows: [] });
    expect(modeFromCliSurface(screens.edits!)).toEqual({ bypassPrompt: false, mode: 'accept-edits', allows: [] });
    expect(modeFromCliSurface(screens.choice!)).toEqual({ bypassPrompt: true, mode: null, allows: [] });
    expect(modeFromCliSurface(screens.policies!)).toMatchObject({ bypassPrompt: false, mode: 'bypass', allows: ['run_shell_command'] });
    expect(modeFromCliSurface(`${screens.choice}\n${screens.yolo}`)).toEqual({ bypassPrompt: true, mode: null, allows: [] });
  });
});
