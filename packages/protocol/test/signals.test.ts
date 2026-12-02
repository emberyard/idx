import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SIGNALS, SIGNAL_AGENTS, SIGNAL_DOC_KEYS, SIGNAL_ERRORS, SIGNAL_FEATURES } from '../src/config-signals.js';
import { LABS } from '../src/config.js';
import { CONTROL_SETTINGS } from '../src/config-control.js';
import { SIGNALS_DOC, buildSignalsDoc, localeLanguage, osMajorMinor, signalAgent, type SignalsFacts } from '../src/signals.js';

const md = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../../TELEMETRY.md'), 'utf8');
const between = (name: string): string => { const m = new RegExp(`<!-- ${name}:start -->([\\s\\S]*?)<!-- ${name}:end -->`).exec(md); if (!m) throw new Error(`TELEMETRY.md has no ${name} block`); return m[1]!; };
const ticks = (t: string): string[] => [...t.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);

const facts: SignalsFacts = { install: '3f2b8c1e-5a47-4d0e-9b6a-1c2d3e4f5a6b', day: '2026-12-01', app: '0.1.86', channel: 'stable', osVersion: '15.4.1', arch: 'arm64', locale: 'en-US', agents: ['claude', 'gemini'] };

describe('ticket 1583: the anonymous usage document', () => {
  it('TELEMETRY.md lists exactly the keys of the schema, in order', () => {
    const rows = between('fields').split('\n').filter((l) => /^\| `/.test(l)).map((l) => /^\| `([^`]+)`/.exec(l)![1]!);
    expect(rows).toEqual([...SIGNAL_DOC_KEYS]);
    expect(Object.keys(SIGNALS_DOC.shape)).toEqual([...SIGNAL_DOC_KEYS]);
  });
  it('TELEMETRY.md lists exactly the agent, feature and error ids', () => {
    expect(ticks(between('agents'))).toEqual([...SIGNAL_AGENTS]);
    expect(ticks(between('features'))).toEqual([...SIGNAL_FEATURES]);
    expect(ticks(between('errors'))).toEqual([...SIGNAL_ERRORS]);
  });
  it('the example in TELEMETRY.md is a valid document', () => {
    const json = /```json\n([\s\S]*?)```/.exec(md)![1]!;
    expect(() => SIGNALS_DOC.parse(JSON.parse(json))).not.toThrow();
  });
  it('the schema is strict: an extra key is refused', () => {
    const doc = buildSignalsDoc(facts, { chats: {}, replies: {}, features: {}, errors: {} });
    expect(() => SIGNALS_DOC.parse({ ...doc, project: 'x' })).toThrow();
    expect(() => SIGNALS_DOC.parse({ ...doc, features: { 'my-secret-project': 1 } })).toThrow();
    expect(() => SIGNALS_DOC.parse({ ...doc, chats: { 'some custom agent': 1 } })).toThrow();
  });
  it('minutes is left out when it was not measured, and a measured zero stays', () => {
    expect('minutes' in buildSignalsDoc(facts, { chats: {}, replies: {}, features: {}, errors: {} })).toBe(false);
    expect(buildSignalsDoc(facts, { chats: {}, replies: {}, features: {}, errors: {}, frontMs: 0 }).minutes).toBe(0);
    expect(buildSignalsDoc(facts, { chats: {}, replies: {}, features: {}, errors: {}, frontMs: 125_000 }).minutes).toBe(2);
  });
  it('a custom agent is counted as custom and never named; unknown feature and error ids are dropped', () => {
    const doc = buildSignalsDoc({ ...facts, agents: ['claude', 'my-private-agent', 'acp'] }, { chats: { 'my-private-agent': 2, acp: 1, claude: 1 }, replies: {}, features: { files: 1, 'secret-feature': 9 }, errors: { 'start-failure': 1, boom: 3 } });
    expect(doc.agents).toEqual(['claude', 'custom']);
    expect(doc.chats).toEqual({ custom: 3, claude: 1 });
    expect(doc.features).toEqual({ files: 1 });
    expect(doc.errors).toEqual({ 'start-failure': 1 });
    expect(signalAgent('acp')).toBe('custom');
  });
  it('os, locale and chip are cut down', () => {
    expect(osMajorMinor('15.4.1')).toBe('15.4');
    expect(osMajorMinor('MacBook-Pro-of-Someone')).toBe('0.0');
    expect(localeLanguage('pt_BR')).toBe('pt');
    expect(localeLanguage('Janes-Mac')).toBe('und');
    expect(buildSignalsDoc({ ...facts, arch: 'riscv' }, { chats: {}, replies: {}, features: {}, errors: {} }).chip).toBe('x64');
  });
  it('hostile seed data never reaches the serialised document', () => {
    const hostile = ['/Users/jane.doe/secret-project', 'jane.doe@example.com', 'Project Jane Doe Birthday Surprise', 'Janes-MacBook-Pro.local', 'C02XK1ABCDEF', '192.168.1.77', '~/Library/Private'];
    const doc = buildSignalsDoc(
      { ...facts, install: facts.install, osVersion: `15.4 ${hostile[0]}`, locale: `en ${hostile[1]}`, arch: hostile[3]!, agents: [...hostile, 'claude'], app: facts.app },
      { chats: Object.fromEntries(hostile.map((h) => [h, 1])), replies: Object.fromEntries(hostile.map((h) => [h, 2])), features: Object.fromEntries(hostile.map((h) => [h, 3])), errors: Object.fromEntries(hostile.map((h) => [h, 4])), frontMs: 60_000 },
    );
    const text = JSON.stringify(doc);
    for (const h of hostile) expect(text).not.toContain(h);
    for (const w of ['jane', 'Jane', 'secret', 'example.com', 'Birthday', 'MacBook', 'C02XK1', '192.168', 'Library']) expect(text).not.toContain(w);
    expect(Object.keys(doc).every((k) => (SIGNAL_DOC_KEYS as readonly string[]).includes(k))).toBe(true);
  });
  it('the endpoint is https, and the Labs row and hidden settings are in place (ships On)', () => {
    expect(SIGNALS.endpoint).toMatch(/^https:\/\//);
    const lab = LABS.features.find((f) => f.id === SIGNALS.labId);
    expect(lab?.ships).toBe('on');
    expect(CONTROL_SETTINGS.usageSignals?.access).toBe('hidden');
    expect(CONTROL_SETTINGS.usageSignals?.default).toBe(true);
  });
});
