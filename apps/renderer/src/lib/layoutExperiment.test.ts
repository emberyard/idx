import { describe, expect, it } from 'vitest';
import {
  claudeColumnPx, claudeOpensPanel, emptySpacePct, parseLayoutDirection, readLayoutDirection,
  tabletSplits, typeScalePx, workspaceSplits,
} from './layoutExperiment';

describe('IDX-1219 layout experiment', () => {
  it('stays off unless a developer asks for a direction', () => {
    expect(parseLayoutDirection(null)).toBe('off');
    expect(parseLayoutDirection('')).toBe('off');
    expect(parseLayoutDirection('wide')).toBe('off');
    expect(readLayoutDirection('', null)).toBe('off');
    expect(readLayoutDirection('?theme=dark', 'nope')).toBe('off');
  });

  it('reads claude or workspace from the query, then from storage', () => {
    expect(readLayoutDirection('?exp=claude', 'workspace')).toBe('claude');
    expect(readLayoutDirection('?layout=B', null)).toBe('workspace');
    expect(readLayoutDirection('', 'a')).toBe('claude');
    expect(readLayoutDirection('', 'workspace')).toBe('workspace');
  });

  it('grows the Claude column from 760 to 1100 and steps type at 1920, 2560 and 3840', () => {
    expect(claudeColumnPx(1440)).toBeGreaterThanOrEqual(760);
    expect(claudeColumnPx(1440)).toBeLessThan(claudeColumnPx(2560));
    expect(claudeColumnPx(2560)).toBeLessThan(claudeColumnPx(3840));
    expect(claudeColumnPx(3840)).toBe(1100);
    expect(claudeColumnPx(5120)).toBe(1100);
    expect(claudeColumnPx(800)).toBe(760);
    expect(typeScalePx(1440)).toBe(15);
    expect(typeScalePx(1920)).toBe(16);
    expect(typeScalePx(2560)).toBe(17);
    expect(typeScalePx(3840)).toBe(18);
  });

  it('uses less empty window than a 780 px column at 2560 and 3840', () => {
    const sidebar = 256;
    const at = (w: number) => emptySpacePct(w, claudeColumnPx(w), sidebar);
    expect(at(2560)).toBeLessThan(emptySpacePct(2560, 780, sidebar));
    expect(at(3840)).toBeLessThan(emptySpacePct(3840, 890, sidebar));
    expect(at(2560)).toBeLessThan(70);
  });

  it('splits the workspace only from 2200, and the tablet only for that direction from 768', () => {
    expect(workspaceSplits(2199)).toBe(false);
    expect(workspaceSplits(2200)).toBe(true);
    expect(tabletSplits(767, 'workspace')).toBe(false);
    expect(tabletSplits(768, 'workspace')).toBe(true);
    expect(tabletSplits(1024, 'claude')).toBe(false);
    expect(tabletSplits(1024, 'off')).toBe(false);
  });

  it('opens the changes pane on a wide Claude window only when the chat has work', () => {
    expect(claudeOpensPanel(2560, false)).toBe(false);
    expect(claudeOpensPanel(1440, true)).toBe(false);
    expect(claudeOpensPanel(1920, true)).toBe(true);
    expect(claudeOpensPanel(3840, true)).toBe(true);
  });
});
