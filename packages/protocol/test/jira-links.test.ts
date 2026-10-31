import { describe, expect, it } from 'vitest';
import { JIRA_LINKS } from '../src/config-jira.js';
import { adfToText, checksOf, isTicketKey, normalizeJiraSite, ticketDraftText } from '../src/jira-links.js';

describe('Jira helpers (IDX-726)', () => {
  it('knows a ticket key', () => {
    for (const k of ['IDX-1', 'IDX-726', 'AB-9999999', 'A1_B-12']) expect(isTicketKey(k)).toBe(true);
    for (const k of ['idx-1', 'IDX-0', 'IDX-', 'I-1', 'IDX-12 ', ' IDX-12', 'IDX-12/x', 'IDX-1.5', 'X'.repeat(12) + '-1']) expect(isTicketKey(k)).toBe(false);
    expect('see IDX-12, ok'.match(JIRA_LINKS.keyInText)?.[0]).toBe('IDX-12');
  });
  it('keeps only the origin of an https site, loopback http for tests, nothing else', () => {
    expect(normalizeJiraSite('team.atlassian.net/jira/x?y=1')).toBe('https://team.atlassian.net');
    expect(normalizeJiraSite(' https://team.atlassian.net/ ')).toBe('https://team.atlassian.net');
    expect(normalizeJiraSite('http://127.0.0.1:8123/z')).toBe('http://127.0.0.1:8123');
    for (const bad of ['', 'http://team.atlassian.net', 'ftp://x.net', 'javascript:alert(1)', 'https://u:p@x.net', 'https://']) expect(normalizeJiraSite(bad)).toBeNull();
  });
  it('turns an ADF description into plain text, tolerant of unknown nodes', () => {
    expect(adfToText({ type: 'doc', content: [{ type: 'heading', content: [{ type: 'text', text: 'Why' }] }, { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }, { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] }] }, { type: 'mystery', content: [{ type: 'text', text: 'kept' }] }] })).toBe('Why\n1. one\n2. two\nkept');
    expect(adfToText(null)).toBe('');
    expect(adfToText('plain')).toBe('plain');
    expect(adfToText({})).toBe('');
  });
  it('builds the draft: title, blank line, description, cut when long', () => {
    expect(ticketDraftText('IDX-1', ' Fix it ', 'Body')).toBe('IDX-1: Fix it\n\nBody\n');
    expect(ticketDraftText('IDX-1', 'T', '')).toContain(JIRA_LINKS.copy.noDescription);
    const long = ticketDraftText('IDX-1', 'T', 'x'.repeat(JIRA_LINKS.maxDescriptionChars + 50));
    expect(long).toContain(JIRA_LINKS.copy.descriptionCut);
    expect(long.length).toBeLessThan(JIRA_LINKS.maxDescriptionChars + 100);
  });
  it('rolls checks up: failure wins, then running, then passing; unknown is never passing', () => {
    expect(checksOf(null)).toBe('none');
    expect(checksOf([])).toBe('none');
    expect(checksOf([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { status: 'COMPLETED', conclusion: 'SKIPPED' }])).toBe('passing');
    expect(checksOf([{ status: 'COMPLETED', conclusion: 'SUCCESS' }, { status: 'QUEUED' }])).toBe('pending');
    expect(checksOf([{ status: 'QUEUED' }, { status: 'COMPLETED', conclusion: 'TIMED_OUT' }])).toBe('failing');
    expect(checksOf([{ state: 'SUCCESS' }, { state: 'ERROR' }])).toBe('failing');
    expect(checksOf([{ state: 'EXPECTED' }])).toBe('pending');
    expect(checksOf([{ weird: true }])).toBe('pending');
  });
});
