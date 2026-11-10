import { ELICITATION } from '#config';
import { focusCardIfIdle, focusIsIdle } from './cardFocus';
import { ExternalLink, FormInput, TriangleAlert } from 'lucide-react';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { preload } from '../host/preload';
import type { Permission } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions } from '../store/context';
import { Button, Input } from '../ui';
import { buildContent, type Field, fieldError, type FieldValue, type FormValues, initialValues, parseSchema, urlParts } from './elicitationForm';
import { CardShell, StoppedNote } from './PermissionCard';

/*
 * ticket 234: an MCP server asking the user for input. A calm card in the thread: who is asking, why, the fields (form mode) or the
 * full address (URL mode), then Submit / Decline / Cancel. It never answers by itself (no timer, no judge, no default), and a
 * password-like field is masked with a warning. Everything is reachable by Tab; Enter in a field submits when it is valid.
 * Decline = "I do not want to answer" (the server is told so); Cancel = close it without answering.
 */
const copy = ELICITATION.copy;

export function ElicitationCard({ permission, active, enter }: { permission: Permission; active: boolean; enter: boolean }) {
  const req = permission.elicitation;
  if (!req) return null;
  return (
    <>
      {req.mode === 'url'
        ? <UrlCard permission={permission} active={active} enter={enter} />
        : <FormCard permission={permission} active={active} enter={enter} />}
      <StoppedNote sessionId={permission.sessionId} />
    </>
  );
}

function useReply(permission: Permission) {
  const actions = useActions();
  return (action: 'accept' | 'decline' | 'cancel', content?: Record<string, string | number | boolean | string[]>) =>
    void actions.answerPermission(permission.sessionId, permission.id, action === 'accept' ? 'allow' : 'deny', { elicitation: { action, ...(content ? { content } : {}) } });
}

function Footer({ children }: { children: React.ReactNode }) {
  return <div className="mt-3 flex flex-wrap items-center gap-2">{children}</div>;
}

function FormCard({ permission, active, enter }: { permission: Permission; active: boolean; enter: boolean }) {
  const req = permission.elicitation!;
  const reply = useReply(permission);
  const { fields, total } = useMemo(() => parseSchema(req), [req]);
  const [values, setValues] = useState<FormValues>(() => initialValues(fields));
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [tried, setTried] = useState(false);
  const root = useRef<HTMLFormElement>(null);
  const errors = Object.fromEntries(fields.map((f) => [f.name, fieldError(f, values[f.name])]));
  const valid = fields.every((f) => errors[f.name] === undefined);
  useEffect(() => {
    // Focus the first FIELD, never a button: with no fields the card itself takes focus, so a stray Enter cannot Submit.
    // ticket 384: and only when nothing else has focus: a form that arrives while you type in the composer must not take the keys.
    if (active && focusIsIdle()) (root.current?.querySelector<HTMLElement>('input:not([type=hidden]), select, textarea') ?? root.current?.closest<HTMLElement>('[data-permission-card]'))?.focus({ focusVisible: false });
  }, [active, permission.id]);
  const set = (name: string, v: FieldValue) => setValues((s) => ({ ...s, [name]: v }));
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    setTried(true);
    if (valid) reply('accept', buildContent(fields, values));
    else root.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus();
  };
  return (
    <CardShell label="Request for input" tone="warning" enter={enter} sessionId={permission.sessionId} icon={<FormInput aria-hidden className="size-icon" />} title={copy.title(req.serverName)}>
      <p className="mt-1 text-xs text-muted-foreground">{copy.from(req.serverName)}</p>
      {req.message ? <p data-elicitation-message className="mt-2 whitespace-pre-wrap wrap-anywhere text-sm text-foreground">{req.message}</p> : null}
      <form ref={root} onSubmit={submit} noValidate aria-label={copy.title(req.serverName)} className="mt-3 flex flex-col gap-3">
        {fields.length === 0 ? <p className="text-sm text-muted-foreground">{copy.noFields}</p> : null}
        {fields.map((f) => (
          <FieldRow key={f.name} field={f} value={values[f.name]} error={tried || touched[f.name] ? errors[f.name] : undefined}
            onChange={(v) => set(f.name, v)} onBlur={() => setTouched((t) => ({ ...t, [f.name]: true }))} />
        ))}
        {total > fields.length ? <p className="text-xs text-muted-foreground">{copy.tooMany(fields.length, total)}</p> : null}
        <Footer>
          <Button type="submit" size="sm" disabled={tried && !valid}>{copy.submit}</Button>
          <Button type="button" size="sm" variant="ghost" title={copy.declineHint} onClick={() => reply('decline')}>{copy.decline}</Button>
          <Button type="button" size="sm" variant="ghost-muted" title={copy.cancelHint} onClick={() => reply('cancel')}>{copy.cancel}</Button>
        </Footer>
      </form>
    </CardShell>
  );
}

function FieldRow({ field: f, value, error, onChange, onBlur }: { field: Field; value: FieldValue; error: string | undefined; onChange: (v: FieldValue) => void; onBlur: () => void }) {
  const id = useId();
  const described = [f.description ? `${id}-d` : '', error ? `${id}-e` : '', f.secret ? `${id}-s` : ''].filter(Boolean).join(' ') || undefined;
  const common = { id, 'aria-invalid': error !== undefined || undefined, 'aria-describedby': described, onBlur };
  let control: React.ReactNode;
  if (f.kind === 'boolean') {
    control = (
      <label className="flex items-center gap-2 text-sm text-foreground">
        <input {...common} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} className="accent-current" />
        <span>{f.label}{f.required ? <span className="text-muted-foreground"> · {copy.required}</span> : null}</span>
      </label>
    );
  } else if (f.kind === 'select') {
    const opts = f.options ?? [];
    control = opts.length <= ELICITATION.radioMax ? (
      <div role="radiogroup" aria-labelledby={`${id}-l`} className="flex flex-col gap-1">
        {opts.map((o) => (
          <label key={o.value} className={cn('flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm hover:bg-hover', value === o.value ? 'border-input bg-hover' : 'border-transparent')}>
            <input type="radio" name={id} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} onBlur={onBlur} className="accent-current" />
            <span className="text-foreground">{o.label}</span>
          </label>
        ))}
      </div>
    ) : (
      <select {...common} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
        className="h-input w-full rounded-lg border border-field-border bg-background px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <option value="">{copy.choose}</option>
        {opts.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    );
  } else if (f.kind === 'multi') {
    const chosen = Array.isArray(value) ? value : [];
    control = (
      <div role="group" aria-labelledby={`${id}-l`} className="flex flex-col gap-1">
        {(f.options ?? []).map((o) => (
          <label key={o.value} className={cn('flex cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1.5 text-sm hover:bg-hover', chosen.includes(o.value) ? 'border-input bg-hover' : 'border-transparent')}>
            <input type="checkbox" checked={chosen.includes(o.value)} onBlur={onBlur}
              onChange={() => onChange(chosen.includes(o.value) ? chosen.filter((c) => c !== o.value) : [...chosen, o.value])} className="accent-current" />
            <span className="text-foreground">{o.label}</span>
          </label>
        ))}
      </div>
    );
  } else if (f.kind === 'number') {
    control = <Input {...common} type="number" inputMode="decimal" step={f.integer ? 1 : 'any'} {...(f.min !== undefined ? { min: f.min } : {})} {...(f.max !== undefined ? { max: f.max } : {})}
      value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.valueAsNumber)} />;
  } else {
    const type = f.secret ? 'password' : f.format === 'email' ? 'email' : f.format === 'date' ? 'date' : f.format === 'date-time' ? 'datetime-local' : 'text';
    control = <Input {...common} type={type} autoComplete="off" maxLength={f.maxLength ?? ELICITATION.textMaxChars}
      value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} />;
  }
  return (
    <div data-elicitation-field={f.name} className="flex min-w-0 flex-col gap-1">
      {f.kind !== 'boolean' ? (
        <label id={`${id}-l`} htmlFor={f.kind === 'text' || f.kind === 'number' ? id : undefined} className="text-sm font-medium text-foreground">
          {f.label}{f.required ? <span className="font-normal text-muted-foreground"> · {copy.required}</span> : null}
        </label>
      ) : null}
      {f.description ? <p id={`${id}-d`} className="text-xs text-muted-foreground">{f.description}</p> : null}
      {control}
      {f.secret ? <p id={`${id}-s`} className="text-xs text-muted-foreground"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{copy.secretWarn}</p> : null}
      {error ? <p id={`${id}-e`} role="alert" className="text-xs text-danger-text">{error}</p> : null}
    </div>
  );
}

function UrlCard({ permission, active, enter }: { permission: Permission; active: boolean; enter: boolean }) {
  const req = permission.elicitation!;
  const reply = useReply(permission);
  const u = urlParts(req.url);
  const open = useRef<HTMLButtonElement>(null);
  // The card takes focus, not "Open": opening a page needs a deliberate press on the button.
  useEffect(() => { if (active) focusCardIfIdle(open.current); }, [active, permission.id]);
  const go = () => {
    if (!u.ok) return;
    void preload().openExternal(u.url);
    reply('accept');
  };
  const rest = u.ok ? u.url.replace(u.host, '\u0000').split('\u0000') : [];
  return (
    <CardShell label="Request to open a page" tone="warning" enter={enter} sessionId={permission.sessionId} icon={<ExternalLink aria-hidden className="size-icon" />} title={copy.titleUrl(req.serverName)}>
      <p className="mt-1 text-xs text-muted-foreground">{copy.from(req.serverName)}</p>
      {req.message ? <p data-elicitation-message className="mt-2 whitespace-pre-wrap wrap-anywhere text-sm text-foreground">{req.message}</p> : null}
      {u.ok ? (
        <div className="mt-2 flex flex-col gap-1">
          <p className="text-xs text-muted-foreground">{copy.urlHost}: <strong data-elicitation-host className="font-semibold text-foreground">{u.host}</strong></p>
          {/* The full address, as text only: it is not a link, so nothing can open it by accident. */}
          <p data-elicitation-url className="rounded-md bg-well px-3 py-2 font-mono text-code-inline wrap-anywhere text-well-foreground">
            {rest[0]}<mark className="bg-transparent font-semibold text-foreground">{u.host}</mark>{rest.slice(1).join(u.host)}
          </p>
          {u.unusual ? <p role="alert" className="text-xs text-muted-foreground"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{copy.urlWarnIdn}</p> : null}
        </div>
      ) : <p role="alert" className="mt-2 text-sm text-danger-text">{copy.badUrl}</p>}
      <p className="mt-2 text-xs text-muted-foreground">{copy.urlConsent}</p>
      <Footer>
        <Button ref={open} size="sm" disabled={!u.ok} onClick={go}>{copy.openPage}</Button>
        <Button size="sm" variant="ghost" title={copy.declineHint} onClick={() => reply('decline')}>{copy.decline}</Button>
        <Button size="sm" variant="ghost-muted" title={copy.cancelHint} onClick={() => reply('cancel')}>{copy.cancel}</Button>
      </Footer>
    </CardShell>
  );
}
