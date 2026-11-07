import { describe, expect, it } from 'vitest';
import {
  cliBinaryNames, cliSearchDirs, desktopDataRoot, fallbackShellFor, hostDataPaths, idxPaths,
  isCliPathDir, loginShellInvocation, otherClickHint, revealInFolderLabel, shortcutAccelerator, showHereLabel, CLAUDE_CLI,
} from '../src/config.js';

describe('desktop data folder', () => {
  it('macOS matches idxPaths exactly', () => {
    expect(desktopDataRoot('/Users/me', 'darwin')).toBe(idxPaths('/Users/me').root);
    expect(hostDataPaths('/Users/me', 'darwin')).toEqual(idxPaths('/Users/me'));
  });

  it('Linux uses XDG, then ~/.local/share', () => {
    expect(desktopDataRoot('/home/me', 'linux', {})).toBe('/home/me/.local/share/IDX');
    expect(desktopDataRoot('/home/me', 'linux', { XDG_DATA_HOME: '/var/idx' })).toBe('/var/idx/IDX');
  });

  it('Windows uses APPDATA, then the roaming folder', () => {
    expect(desktopDataRoot('C:/Users/me', 'win32', { APPDATA: 'C:\\Users\\me\\AppData\\Roaming' })).toBe('C:/Users/me/AppData/Roaming/IDX');
    expect(desktopDataRoot('C:/Users/me', 'win32', {})).toBe('C:/Users/me/AppData/Roaming/IDX');
  });
});

describe('shell and CLI search', () => {
  it('picks a shell per OS', () => {
    expect(fallbackShellFor('darwin')).toBe('/bin/zsh');
    expect(fallbackShellFor('linux')).toBe('/bin/sh');
    expect(fallbackShellFor('win32')).toBe('powershell.exe');
  });

  it('keeps the Mac login-shell invocation', () => {
    expect(loginShellInvocation('darwin', '/bin/zsh', 'echo hi')).toEqual({ file: '/bin/zsh', args: ['-ilc', 'echo hi'] });
    expect(loginShellInvocation('linux', '/bin/bash', 'echo hi')).toEqual({ file: '/bin/bash', args: ['-ilc', 'echo hi'] });
    expect(loginShellInvocation('win32', '', 'echo hi').file).toBe('powershell.exe');
  });

  it('names the file manager for the OS and keeps Finder when the platform is omitted', () => {
    expect(revealInFolderLabel()).toBe('Reveal in Finder');
    expect(revealInFolderLabel('linux')).toBe('Show in folder');
    expect(showHereLabel('win32')).toBe('Show in File Explorer');
    expect(otherClickHint()).toBe('⌘-click');
    expect(otherClickHint('linux')).toBe('Ctrl-click');
  });

  it('keeps the Mac candidate list and adds Linux folders after it', () => {
    expect(cliSearchDirs('darwin', CLAUDE_CLI.candidateDirs)).toBe(CLAUDE_CLI.candidateDirs);
    const linux = cliSearchDirs('linux', CLAUDE_CLI.candidateDirs);
    expect(linux.slice(0, CLAUDE_CLI.candidateDirs.length)).toEqual([...CLAUDE_CLI.candidateDirs]);
    expect(linux).toContain('/usr/bin');
    expect(cliSearchDirs('win32', CLAUDE_CLI.candidateDirs)).not.toContain('/opt/homebrew/bin');
  });

  it('looks for claude.exe only on Windows, and only accepts drive paths there', () => {
    expect(cliBinaryNames('claude', 'darwin')).toEqual(['claude']);
    expect(cliBinaryNames('claude', 'win32')).toEqual(['claude.exe', 'claude']);
    expect(isCliPathDir('/usr/bin', 'linux')).toBe(true);
    expect(isCliPathDir('C:\\Users\\me\\bin', 'win32')).toBe(true);
    expect(isCliPathDir('/usr/bin', 'win32')).toBe(false);
  });
});

describe('shortcut accelerators', () => {
  it('spells Command on macOS and CmdOrCtrl elsewhere', () => {
    expect(shortcutAccelerator('mod+k')).toBe('Cmd+K');
    expect(shortcutAccelerator('mod+k', 'darwin')).toBe('Cmd+K');
    expect(shortcutAccelerator('mod+k', 'linux')).toBe('CmdOrCtrl+K');
    expect(shortcutAccelerator('mod+shift+n', 'win32')).toBe('CmdOrCtrl+Shift+N');
  });
});
