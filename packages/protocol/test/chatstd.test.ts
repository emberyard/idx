import { describe, expect, it } from 'vitest';
import {
  CHAT_SURFACE, branchChipText, effortParenToDot, lineIsOnlyPath, skipLead, workersLine,
} from '../src/config-chatstd.js';

describe('chat surface words', () => {
  it('a chat the person starts works in the project folder', () => {
    expect(CHAT_SURFACE.defaultOwnCopy).toBe(false);
  });

  it('names workers only when this chat has one, and keeps needs-you apart', () => {
    expect(workersLine(2, 1, 3)).toEqual({ text: '2 workers working', needs: '1 needs you' });
    expect(workersLine(1, 0, 1)).toEqual({ text: '1 worker working', needs: null });
    expect(workersLine(0, 2, 2)).toEqual({ text: '2 workers', needs: '2 needs you' });
    expect(workersLine(0, 0, 2)).toEqual({ text: '2 workers', needs: null });
    expect(workersLine(0, 0, 1)).toEqual({ text: '1 worker', needs: null });
    expect(workersLine(0, 0, 0)).toBeNull();
  });

  it('the branch chip adds the copy word only when the chat works in a copy', () => {
    expect(branchChipText('main', false)).toBe('main');
    expect(branchChipText('main', true)).toBe(`main · ${CHAT_SURFACE.copy.suffix}`);
  });

  it('writes an effort the same way the picker does', () => {
    expect(effortParenToDot('Gemini 3.8 Flash (High)')).toBe('Gemini 3.8 Flash · High');
    expect(effortParenToDot('Gemini 3.8 Flash · High')).toBe('Gemini 3.8 Flash · High');
    expect(effortParenToDot('Grok 4.7 Fast')).toBe('Grok 4.7 Fast');
    expect(effortParenToDot('Default (recommended)')).toBe('Default (recommended)');
  });

  it('skips a leading path or a Directory line and keeps a real sentence', () => {
    expect(lineIsOnlyPath('/work/app')).toBe(true);
    expect(lineIsOnlyPath('~/work/app')).toBe(true);
    expect(lineIsOnlyPath('C:\\work\\app')).toBe(true);
    expect(lineIsOnlyPath('src/app.ts')).toBe(true);
    expect(lineIsOnlyPath('https://example.com/a')).toBe(false);
    expect(lineIsOnlyPath('Fix src/app.ts now')).toBe(false);
    expect(skipLead('/work/app\nShip the login fix.')).toBe('Ship the login fix.');
    expect(skipLead('Directory: /work/app\nShip the login fix.')).toBe('Ship the login fix.');
    expect(skipLead('Directory: /work/app Ship the login fix.')).toBe('Ship the login fix.');
    expect(skipLead('Ship the login fix in /work/app.')).toBe('Ship the login fix in /work/app.');
    expect(skipLead('\n\nDirectory: /tmp\n\n')).toBe('');
  });

  it('the switch line is the picker name and nothing else', () => {
    expect(CHAT_SURFACE.switched('Gemini 3.8 Flash · High')).toBe('Switched to Gemini 3.8 Flash · High');
    expect(CHAT_SURFACE.switched('Grok 4.7 Fast')).toBe('Switched to Grok 4.7 Fast');
  });
});
