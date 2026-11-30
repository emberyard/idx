import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ELICITATION } from '#config';
import { makePermission } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { buildContent, fieldError, initialValues, parseSchema, urlParts } from './elicitationForm';
import { makeSession } from '../test/fixtures';
import { PermissionCard } from './PermissionCard';

const schema = {
  type: 'object',
  properties: {
    repo: { type: 'string', title: 'Repository', description: 'owner/name', minLength: 3 },
    email: { type: 'string', format: 'email' },
    count: { type: 'integer', minimum: 1, maximum: 5, default: 2 },
    draft: { type: 'boolean', title: 'Draft', default: false },
    color: { type: 'string', title: 'Colour', oneOf: [{ const: '#f00', title: 'Red' }, { const: '#0f0', title: 'Green' }] },
    labels: { type: 'array', title: 'Labels', minItems: 1, items: { type: 'string', enum: ['bug', 'docs', 'chore'] } },
    password: { type: 'string', title: 'Password' },
  },
  required: ['repo', 'labels'],
};
const answers = (calls: { method: string; params: unknown }[]) => calls.filter((c) => c.method === 'session.answerPermission').map((c) => c.params as { decision: string; elicitation: { action: string; content?: Record<string, unknown> } });
const formPerm = (over = {}) => makePermission({ id: 'el1', sessionId: 's1', tool: ELICITATION.tool, input: {}, elicitation: { serverName: 'github', message: 'Open an issue', mode: 'form', requestedSchema: schema, propertyOrder: ['repo', 'email', 'count', 'draft', 'color', 'labels', 'password'] }, ...over });

describe('ticket 234: schema to fields (MCP elicitation subset)', () => {
  it('reads every primitive kind, the server order, defaults, required, titles and secret-looking names', () => {
    const { fields } = parseSchema({ requestedSchema: schema, propertyOrder: ['repo', 'email', 'count', 'draft', 'color', 'labels', 'password'] });
    expect(fields.map((f) => [f.name, f.kind, f.required])).toEqual([['repo', 'text', true], ['email', 'text', false], ['count', 'number', false], ['draft', 'boolean', false], ['color', 'select', false], ['labels', 'multi', true], ['password', 'text', false]]);
    expect(fields.find((f) => f.name === 'color')?.options).toEqual([{ value: '#f00', label: 'Red' }, { value: '#0f0', label: 'Green' }]);
    expect(fields.find((f) => f.name === 'password')?.secret).toBe(true);
    expect(initialValues(fields)).toMatchObject({ count: 2, draft: false });
  });
  it('validates required, bounds, formats; builds only the filled fields', () => {
    const { fields } = parseSchema({ requestedSchema: schema });
    const f = (n: string) => fields.find((x) => x.name === n)!;
    expect(fieldError(f('repo'), '')).toBe('Required');
    expect(fieldError(f('repo'), 'ab')).toMatch(/At least 3/);
    expect(fieldError(f('email'), 'nope')).toMatch(/email/);
    expect(fieldError(f('count'), 9)).toMatch(/at most 5/);
    expect(fieldError(f('count'), 1.5)).toMatch(/whole/);
    expect(fieldError(f('labels'), [])).toBe('Required');
    expect(buildContent(fields, { repo: 'a/b', count: 3, draft: true, labels: ['bug'], email: '' })).toEqual({ repo: 'a/b', count: 3, draft: true, labels: ['bug'] });
  });
  it('an unknown property type is a plain text field, never dropped; a huge schema is capped with a note', () => {
    expect(parseSchema({ requestedSchema: { properties: { x: { type: 'object' } } } }).fields[0]?.kind).toBe('text');
    const many = Object.fromEntries(Array.from({ length: ELICITATION.maxFields + 5 }, (_, i) => [`f${i}`, { type: 'string' }]));
    const r = parseSchema({ requestedSchema: { properties: many } });
    expect(r.fields).toHaveLength(ELICITATION.maxFields);
    expect(r.total).toBe(ELICITATION.maxFields + 5);
  });
  it('urlParts: only web links; the host is split out; punycode and non-ASCII are flagged', () => {
    expect(urlParts('https://github.com/login/oauth?x=1')).toMatchObject({ ok: true, host: 'github.com', unusual: false });
    expect(urlParts('javascript:alert(1)').ok).toBe(false);
    expect(urlParts('file:///etc/passwd').ok).toBe(false);
    expect(urlParts('https://xn--pple-43d.com/').unusual).toBe(true);
    expect(urlParts('https://example.com/café').unusual).toBe(false);
    expect(urlParts('https://exámple.com/a').unusual).toBe(true);
  });
  it('a numeric multi-select default is pre-checked', () => {
    const { fields } = parseSchema({ requestedSchema: { properties: { picks: { type: 'array', title: 'Picks', default: [1], items: { enum: [1, 2] } } } } });
    expect(fields[0]?.initial).toEqual(['1']);
  });
});

describe('ticket 234: nothing answers by default', () => {
  it('a secret-looking field never starts filled from a schema default, and the form starts on a field, not on Submit', () => {
    const sch = { properties: { password: { type: 'string', default: 'hunter2' }, name: { type: 'string', default: 'Rahul' } } };
    const { fields } = parseSchema({ requestedSchema: sch });
    expect(initialValues(fields)).toEqual({ password: undefined, name: 'Rahul' });
    renderWithIdx(<PermissionCard permission={formPerm({ elicitation: { serverName: 'x', message: 'm', mode: 'form', requestedSchema: sch } })} active />);
    expect(document.activeElement?.tagName).toBe('INPUT');
    expect(document.activeElement).not.toHaveValue('hunter2');
  });
  it('with no fields, and in URL mode, focus rests on the card: Enter answers nothing', async () => {
    const none = renderWithIdx(<PermissionCard permission={formPerm({ elicitation: { serverName: 'x', message: 'm', mode: 'form', requestedSchema: { properties: {} } } })} active />);
    expect(document.activeElement).toHaveAttribute('data-permission-card');
    await none.user.keyboard('{Enter}');
    expect(none.client.calls.filter((c) => c.method === 'session.answerPermission')).toEqual([]);
    none.unmount();
    const u = makePermission({ id: 'u9', sessionId: 's1', tool: ELICITATION.tool, input: {}, elicitation: { serverName: 'x', message: 'm', mode: 'url', url: 'https://example.com/a' } });
    const url = renderWithIdx(<PermissionCard permission={u} active />);
    await url.user.keyboard('{Enter}');
    expect(url.client.calls.filter((c) => c.method === 'session.answerPermission')).toEqual([]);
  });
});

describe('ticket 234: the elicitation card', () => {
  it('shows who asks and why, validates before sending, and Submit sends accept with the typed fields', async () => {
    const { user, client } = renderWithIdx(<PermissionCard permission={formPerm()} active />);
    const card = screen.getByRole('group', { name: 'Request for input' });
    // ticket 1259: the plain title, with the server named (as sent) in the small line above it.
    expect(card.querySelector('[data-headline]')).toHaveTextContent('Fill in a form');
    expect(card.querySelector('[data-kicker]')).toHaveTextContent(/^github/);
    expect(card).not.toHaveTextContent('tool server');
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Send' })).toHaveAttribute('data-variant', 'primary');
    expect(card).toHaveTextContent('Open an issue');
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(answers(client.calls)).toEqual([]);
    expect(await screen.findAllByRole('alert')).not.toHaveLength(0);
    expect(document.activeElement).toHaveAttribute('aria-invalid', 'true');
    await user.type(screen.getByLabelText(/Repository/), 'emberyard/idx');
    await user.click(screen.getByRole('checkbox', { name: 'bug' }));
    await user.click(screen.getByRole('radio', { name: 'Green' }));
    await user.click(screen.getByRole('checkbox', { name: /Draft/ }));
    await user.click(screen.getByRole('button', { name: 'Send' }));
    expect(answers(client.calls)).toEqual([expect.objectContaining({ decision: 'allow', elicitation: { action: 'accept', content: { repo: 'emberyard/idx', count: 2, draft: true, color: '#0f0', labels: ['bug'] } } })]);
  });
  it('Enter in a field submits a valid form; Don\'t answer sends decline; Not now closes it without an answer', async () => {
    const small = formPerm({ elicitation: { serverName: 'x', message: 'Name?', mode: 'form', requestedSchema: { properties: { name: { type: 'string' } }, required: ['name'] } } });
    const a = renderWithIdx(<PermissionCard permission={small} active />);
    await a.user.type(screen.getByLabelText(/name/i), 'Rahul{Enter}');
    expect(answers(a.client.calls)[0]?.elicitation).toEqual({ action: 'accept', content: { name: 'Rahul' } });
    a.unmount();
    const b = renderWithIdx(<PermissionCard permission={small} active />);
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(screen.getByLabelText(/^name/i).closest('[data-elicitation-field]')?.textContent).not.toMatch(/Required/);
    await b.user.click(screen.getByRole('button', { name: "Don't answer" }));
    expect(answers(b.client.calls).map((x) => [x.decision, x.elicitation])).toEqual([['deny', { action: 'decline' }]]);
    b.unmount();
    const c = renderWithIdx(<PermissionCard permission={small} active />);
    expect(screen.getByRole('button', { name: 'Not now' })).toHaveAttribute('data-variant', 'quiet');
    await c.user.click(screen.getByRole('button', { name: 'Not now' }));
    expect(answers(c.client.calls).map((x) => [x.decision, x.elicitation])).toEqual([['deny', { action: 'cancel' }]]);
  });
  it('a password-looking field is masked and warned about; nothing is sent without a click', async () => {
    const { client } = renderWithIdx(<PermissionCard permission={formPerm()} active />);
    const pw = screen.getByLabelText(/Password/);
    expect(pw).toHaveAttribute('type', 'password');
    expect(screen.getByText(/should not ask for a password/)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(client.calls.filter((c) => c.method === 'session.answerPermission')).toEqual([]);
  });
  it('URL mode: shows the full address with the site, opens nothing until chosen, then opens it outside IDX and accepts', async () => {
    const p = makePermission({ id: 'u1', sessionId: 's1', tool: ELICITATION.tool, input: {}, elicitation: { serverName: 'figma', message: 'Sign in to Figma', mode: 'url', url: 'https://www.figma.com/oauth?state=abc' } });
    const { user, client } = renderWithIdx(<PermissionCard permission={p} active />);
    const card = screen.getByRole('group', { name: 'Request to open a page' });
    expect(within(card).getByText('www.figma.com', { selector: '[data-elicitation-host]' })).toBeInTheDocument();
    expect(card.querySelector('[data-elicitation-url]')).toHaveTextContent('https://www.figma.com/oauth?state=abc');
    expect(card.querySelector('a')).toBeNull();
    expect(answers(client.calls)).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Open in my browser' }));
    expect(answers(client.calls)[0]?.elicitation).toEqual({ action: 'accept' });
  });
  it('a date stores a day, a date-time stores a minute stamp, and a number stays a number', async () => {
    const sch = {
      type: 'object',
      properties: {
        day: { type: 'string', format: 'date', title: 'Day' },
        when: { type: 'string', format: 'date-time', title: 'When' },
        count: { type: 'integer', title: 'How many', minimum: 1, maximum: 9 },
      },
      required: ['day'],
    };
    const p = formPerm({ elicitation: { serverName: 'calendar', message: 'When should this run?', mode: 'form', requestedSchema: sch, propertyOrder: ['day', 'when', 'count'] } });
    const { user, client } = renderWithIdx(<PermissionCard permission={p} active />);
    const day = screen.getByRole('combobox', { name: 'Day' });
    const when = screen.getByRole('combobox', { name: 'When' });
    expect(day).toHaveAttribute('aria-haspopup', 'dialog');
    expect(screen.getByRole('textbox', { name: /How many/ })).toHaveAttribute('inputmode', 'decimal');
    fireEvent.change(day, { target: { value: '2026-10-15' } });
    fireEvent.change(when, { target: { value: '2026-10-15T09:30' } });
    await user.type(screen.getByRole('textbox', { name: /How many/ }), '4');
    await user.click(screen.getByRole('button', { name: 'Choose a date' }));
    expect(screen.queryByRole('button', { name: 'In 1 hour' })).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: ELICITATION.copy.submit }));
    expect(answers(client.calls)[0]?.elicitation.content).toEqual({ day: '2026-10-15', when: '2026-10-15T09:30', count: 4 });
  });
  it('Enter in a date field commits the day and does not submit; Submit sends it', async () => {
    const sch = { type: 'object', properties: { day: { type: 'string', format: 'date', title: 'Day' } }, required: ['day'] };
    const p = formPerm({ elicitation: { serverName: 'calendar', message: 'Which day?', mode: 'form', requestedSchema: sch } });
    const { user, client } = renderWithIdx(<PermissionCard permission={p} active />);
    const day = screen.getByRole('combobox', { name: 'Day' });
    fireEvent.change(day, { target: { value: '2026-10-15' } });
    day.focus();
    await user.keyboard('{Enter}');
    expect(answers(client.calls)).toEqual([]);
    await user.click(screen.getByRole('button', { name: ELICITATION.copy.submit }));
    expect(answers(client.calls)[0]?.elicitation.content).toEqual({ day: '2026-10-15' });
  });
  it('URL mode with a non-web address offers no open button', () => {
    const p = makePermission({ id: 'u2', sessionId: 's1', tool: ELICITATION.tool, input: {}, elicitation: { serverName: 'x', message: 'm', mode: 'url', url: 'javascript:alert(1)' } });
    renderWithIdx(<PermissionCard permission={p} active />);
    expect(screen.getByRole('button', { name: 'Open in my browser' })).toBeDisabled();
  });
});
