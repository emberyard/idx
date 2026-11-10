import { describe, expect, it } from 'vitest';
import { makePermission } from '../test/fixtures';
import { answerable } from './answerable';

describe('answerable', () => {
  it('a tool permission can be answered in place', () => {
    expect(answerable(makePermission({ tool: 'Bash' }))).toBe(true);
  });
  it('a question, a plan and a form need the chat', () => {
    expect(answerable(makePermission({ tool: 'AskUserQuestion' }))).toBe(false);
    expect(answerable(makePermission({ tool: 'ExitPlanMode' }))).toBe(false);
    expect(answerable(makePermission({ isQuestion: true }))).toBe(false);
  });
});
