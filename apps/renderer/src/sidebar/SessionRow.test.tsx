import { MODELS } from '#config';
import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { rememberModel } from '../composer/modelPrefs';
import { makeProfile, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { rowDetail as rowParts } from './rowDetail';

const rowDetail = (...a: Parameters<typeof rowParts>) => rowParts(...a).map((p) => p.text);
import { SessionRow } from './SessionRow';

// Runtime-shaped list (as the CLI reports it); nothing here is a real model id.
const models = [
  { value: 'default', displayName: 'Default (recommended)', resolvedModel: 'fam-a-5-5', isDefault: true },
  { value: 'fam-a', displayName: 'Fam A 5.5', resolvedModel: 'fam-a-5-5' },
  { value: 'fam-b', displayName: 'Fam B 4.6', resolvedModel: 'fam-b-4-6' },
];
const ctx = { models, projectModel: null, profileModel: null };
const row = (o: Parameters<typeof makeSession>[0]) => {
  renderWithIdx(<SessionRow session={makeSession({ title: 'Row', lastEventAt: Date.now(), ...o })} active={false} now={Date.now()} onSelect={() => {}} />, {
    state: { models, profiles: [makeProfile({ id: 'personal' })] },
  });
  return screen.getByRole('button', { name: /Row/ });
};

describe('rowDetail (IDX-15): only what is not the default', () => {
  it('all defaults → nothing to say', () => {
    expect(rowDetail(makeSession(), ctx)).toEqual([]);
    expect(rowDetail(makeSession({ model: MODELS.defaultAlias, permissionMode: 'ask', kind: 'claude' }), ctx)).toEqual([]);
  });
  it('the model alias that resolves to the cached default is still the default', () => {
    expect(rowDetail(makeSession({ model: 'fam-a' }), ctx)).toEqual([]);
  });
  it('a model other than the default is named', () => {
    expect(rowDetail(makeSession({ model: 'fam-b' }), ctx)).toEqual(['Fam B 4.6']);
  });
  it("the project's remembered model counts as its default", () => {
    expect(rowDetail(makeSession({ model: 'fam-b' }), { ...ctx, projectModel: 'fam-b' })).toEqual([]);
  });
  it('strict precedence: project pick, else profile model, else CLI default (not "matches any")', () => {
    // A project pick makes the CLI default a deviation.
    expect(rowDetail(makeSession({ model: 'fam-a' }), { ...ctx, projectModel: 'fam-b' })).toEqual(['Fam A 5.5']);
    expect(rowDetail(makeSession({ model: MODELS.defaultAlias }), { ...ctx, projectModel: 'fam-b' })).toEqual(['Fam A 5.5']);
    // The profile's model is the default only without a project pick; the pick wins over it.
    expect(rowDetail(makeSession({ model: 'fam-b' }), { ...ctx, profileModel: 'fam-b' })).toEqual([]);
    expect(rowDetail(makeSession({ model: 'fam-b' }), { ...ctx, profileModel: 'fam-b', projectModel: 'fam-a' })).toEqual(['Fam B 4.6']);
    // A session with no model runs the profile's model.
    expect(rowDetail(makeSession(), { ...ctx, profileModel: 'fam-b' })).toEqual([]);
    expect(rowDetail(makeSession(), { ...ctx, profileModel: 'fam-b', projectModel: 'fam-a' })).toEqual(['Fam B 4.6']);
  });
  it('with no cached list a picked alias shows as-is; the default says nothing', () => {
    expect(rowDetail(makeSession({ model: 'fam-b' }), { ...ctx, models: [] })).toEqual(['fam-b']);
    expect(rowDetail(makeSession(), { ...ctx, models: [] })).toEqual([]);
  });
  it("the mode shows only when it is not the mode new chats start in; it is named as in the picker (Mode: Plan only)", () => {
    expect(rowDetail(makeSession({ permissionMode: 'ask' }), ctx)).toEqual([]);
    expect(rowDetail(makeSession({ permissionMode: 'plan' }), ctx)).toEqual(['Mode: Plan only']);
    expect(rowDetail(makeSession({ permissionMode: 'accept-edits' }), ctx)).toEqual(['Mode: Accept edits']);
    expect(rowParts(makeSession({ permissionMode: 'bypass' }), ctx)).toEqual([{ text: 'Mode: Bypass', danger: true, hint: expect.stringContaining('Permission mode: Bypass') }]);
  });
  it("never 'Claude'; 'Gemini' (or 'Shell') when it is not Claude", () => {
    expect(rowDetail(makeSession({ kind: 'claude' }), ctx)).toEqual([]);
    expect(rowDetail(makeSession({ kind: 'gemini' }), ctx)).toEqual(['Gemini']);
    expect(rowDetail(makeSession({ kind: 'shell' }), ctx)).toEqual(['Shell']);
  });
  it('several non-defaults read model · mode · provider', () => {
    expect(rowDetail(makeSession({ model: 'fam-b', permissionMode: 'plan', kind: 'gemini' }), ctx)).toEqual(['Fam B 4.6', 'Mode: Plan only', 'Gemini']);
  });
});

describe('SessionRow (IDX-15)', () => {
  it('a dangerous mode word is in the danger colour; the default mode says nothing', () => {
    const b = row({ permissionMode: 'bypass' });
    expect(b.querySelector('[data-detail]')).toHaveTextContent('Mode: Bypass');
    expect(screen.getByText('Mode: Bypass')).toHaveClass('text-error-foreground');
  });
  it('a default session is one line: status dot, title, relative time; no second line', () => {
    const b = row({});
    expect(screen.getByRole('img', { name: 'Idle' })).toBeInTheDocument();
    expect(b).toHaveTextContent(/^Row\s*now$/);
    expect(b.querySelector('[data-detail]')).toBeNull();
    expect(b).not.toHaveTextContent('Claude');
    expect(b).not.toHaveTextContent('ask');
  });
  it('a non-default session adds a second line', () => {
    const b = row({ model: 'fam-b', permissionMode: 'plan', kind: 'gemini' });
    expect(b.querySelector('[data-detail]')).toHaveTextContent('Fam B 4.6 · Mode: Plan only · Gemini');
  });
  it("reads the project's remembered model from prefs", () => {
    rememberModel('p1', 'fam-b');
    const b = row({ model: 'fam-b' });
    expect(b.querySelector('[data-detail]')).toBeNull();
  });
  it('re-renders when a new model is picked for the project (no other state change)', () => {
    const b = row({ model: 'fam-b' });
    expect(b.querySelector('[data-detail]')).toHaveTextContent('Fam B 4.6');
    act(() => rememberModel('p1', 'fam-b'));
    expect(b.querySelector('[data-detail]')).toBeNull();
    act(() => rememberModel('p1', 'fam-a'));
    expect(b.querySelector('[data-detail]')).toHaveTextContent('Fam B 4.6');
  });
});
