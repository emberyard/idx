import { ELICITATION } from '#config';
import { focusCardIfIdle, focusIsIdle } from './cardFocus';
import { ExternalLink, FormInput, TriangleAlert } from 'lucide-react';
import { type FormEvent, useEffect, useId, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { preload } from '../host/preload';
import type { Permission } from '../host/rpc';
import { cn } from '../lib/cn';
import { useActions } from '../store/context';
import { loadTyped, saveTyped, typedId } from '../store/typedDrafts';
import { Button, Check, DateTime, Input, Radio, RadioGroup, Select, Tooltip } from '../ui';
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
    req.mode === 'url'
      ? <UrlCard permission={permission} active={active} enter={enter} />
      : <FormCard permission={permission} active={active} enter={enter} />
  );
}

function useReply(permission: Permission) {
  const actions = useActions();
  return (action: 'accept' | 'decline' | 'cancel', content?: Record<string, string | number | boolean | string[]>) =>
    void actions.answerPermission(permission.sessionId, permission.id, action === 'accept' ? 'allow' : 'deny', { elicitation: { action, ...(content ? { content } : {}) } });
}

function Footer({ children }: { children: React.ReactNode }) {
  return <div data-answer-row className="flex min-h-control flex-row-reverse flex-wrap items-center justify-start gap-2">{children}</div>;
}

function FormCard({ permission, active, enter }: { permission: Permission; active: boolean; enter: boolean }) {
  const req = permission.elicitation!;
  const reply = useReply(permission);
  const { fields, total } = useMemo(() => parseSchema(req), [req]);
  // ticket 1971: what was typed stays until the form is answered; a password-like field is never written to disk.
  const draftId = typedId.form(permission.id);
  const [values, setValues] = useState<FormValues>(() => ({ ...initialValues(fields), ...loadTyped<FormValues>(draftId) }));
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [tried, setTried] = useState(false);
  const root = useRef<HTMLFormElement>(null);
  const formId = useId();
  const errors = Object.fromEntries(fields.map((f) => [f.name, fieldError(f, values[f.name])]));
  const valid = fields.every((f) => errors[f.name] === undefined);
  useEffect(() => {
    // Focus the first FIELD, never a button: with no fields the card itself takes focus, so a stray Enter cannot Submit.
    // ticket 384: and only when nothing else has focus: a form that arrives while you type in the composer must not take the keys.
    if (active && focusIsIdle()) (root.current?.querySelector<HTMLElement>('input:not([type=hidden]), select, textarea') ?? root.current?.closest<HTMLElement>('[data-permission-card]'))?.focus({ focusVisible: false });
  }, [active, permission.id]);
  const set = (name: string, v: FieldValue) => {
    const next = { ...values, [name]: v };
    setValues(next);
    saveTyped(draftId, Object.fromEntries(Object.entries(next).filter(([n]) => fields.some((f) => f.name === n && !f.secret))));
  };
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (valid) { reply('accept', buildContent(fields, values)); return; }
    flushSync(() => setTried(true));
    root.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus();
  };
  return (
    <CardShell label="Request for input" who={req.serverName} enter={enter} sessionId={permission.sessionId} icon={<FormInput aria-hidden />} title={copy.cardTitle} footer={
      <Footer>
        <Button type="submit" form={formId} size="sm" variant="primary" disabled={tried && !valid}>{copy.submit}</Button>
        <Tooltip label={copy.declineHint}><Button type="button" size="sm" variant="secondary" onClick={() => reply('decline')}>{copy.decline}</Button></Tooltip>
        <Tooltip label={copy.laterHint}><Button type="button" size="sm" variant="quiet" onClick={() => reply('cancel')}>{copy.later}</Button></Tooltip>
      </Footer>
    }>
      {req.message ? <p data-elicitation-message className="whitespace-pre-wrap wrap-anywhere type-ui text-muted-foreground">{req.message}</p> : null}
      <form id={formId} ref={root} onSubmit={submit} noValidate aria-label={copy.title(req.serverName)} className="mt-3 flex flex-col gap-3">
        {fields.length === 0 ? <p className="text-sm text-muted-foreground">{copy.noFields}</p> : null}
        {fields.map((f) => (
          <FieldRow key={f.name} field={f} value={values[f.name]} error={tried || touched[f.name] ? errors[f.name] : undefined}
            onChange={(v) => set(f.name, v)} onBlur={() => setTouched((t) => ({ ...t, [f.name]: true }))} />
        ))}
        {total > fields.length ? <p className="text-xs text-muted-foreground">{copy.tooMany(fields.length, total)}</p> : null}
      </form>
      <StoppedNote sessionId={permission.sessionId} />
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
      <div className="flex items-center gap-1 text-sm text-foreground">
        <Check {...common} checked={value === true} onChange={(e) => onChange(e.target.checked)} />
        <label htmlFor={id}>{f.label}{f.required ? null : <span className="text-muted-foreground"> · {copy.optional}</span>}</label>
      </div>
    );
  } else if (f.kind === 'select') {
    const opts = f.options ?? [];
    control = opts.length <= ELICITATION.radioMax ? (
      <RadioGroup label={f.label} className="gap-1">
        {opts.map((o) => (
          <Radio key={o.value} name={id} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} onBlur={onBlur}
            className={cn('-mx-2.5 rounded-md border px-2.5 py-1.5 type-ui hover:bg-hover', value === o.value ? 'border-input bg-hover' : 'border-transparent')}>
            <span className="text-foreground">{o.label}</span>
          </Radio>
        ))}
      </RadioGroup>
    ) : (
      <div onBlur={onBlur}>
        <Select id={id} aria-describedby={described} invalid={error !== undefined} label={f.label} emptyText={copy.choose} value={typeof value === 'string' ? value : ''}
          onValueChange={(v) => onChange(v === '' ? undefined : v)} options={[{ id: '', label: copy.choose }, ...opts.map((o) => ({ id: o.value, label: o.label }))]} />
      </div>
    );
  } else if (f.kind === 'multi') {
    const chosen = Array.isArray(value) ? value : [];
    control = (
      <div role="group" aria-labelledby={`${id}-l`} className="flex flex-col gap-1">
        {(f.options ?? []).map((o) => (
          <div key={o.value} className="flex items-center gap-1 text-sm">
            <Check id={`${id}-${o.value}`} checked={chosen.includes(o.value)} onBlur={onBlur}
              onChange={() => onChange(chosen.includes(o.value) ? chosen.filter((c) => c !== o.value) : [...chosen, o.value])} />
            <label htmlFor={`${id}-${o.value}`} className="text-foreground">{o.label}</label>
          </div>
        ))}
      </div>
    );
  } else if (f.kind === 'number') {
    control = <Input {...common} type="text" inputMode="decimal" autoComplete="off" className="w-28"
      value={value === undefined ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)} />;
  } else if (f.format === 'date' || f.format === 'date-time') {
    // A date schema stores YYYY-MM-DD. A date-time schema stores YYYY-MM-DDTHH:mm. Bounds stay off: min and max on a field are numbers.
    control = (
      <DateTime
        {...common}
        label={f.label}
        mode={f.format === 'date' ? 'date' : 'datetime'}
        value={typeof value === 'string' ? value : ''}
        onValueChange={(v) => onChange(v === '' ? undefined : v)}
      />
    );
  } else {
    const type = f.secret ? 'password' : f.format === 'email' ? 'email' : 'text';
    control = <Input {...common} type={type} autoComplete="off" maxLength={f.maxLength ?? ELICITATION.textMaxChars}
      value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} />;
  }
  return (
    <div data-elicitation-field={f.name} className="flex min-w-0 flex-col gap-1">
      {f.kind !== 'boolean' ? (
        <label id={`${id}-l`} htmlFor={f.kind === 'text' || f.kind === 'number' ? id : undefined} className="text-sm font-medium text-foreground">
          {f.label}{f.required ? null : <span className="font-normal text-muted-foreground"> · {copy.optional}</span>}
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
    <CardShell label="Request to open a page" who={req.serverName} enter={enter} sessionId={permission.sessionId} icon={<ExternalLink aria-hidden />} title={copy.cardTitleUrl} footer={
        <Footer>
          <Button ref={open} size="sm" variant="primary" disabled={!u.ok} onClick={go}>{copy.openPage}</Button>
          <Tooltip label={copy.declineHint}><Button size="sm" variant="secondary" onClick={() => reply('decline')}>{copy.decline}</Button></Tooltip>
          <Tooltip label={copy.laterHint}><Button size="sm" variant="quiet" onClick={() => reply('cancel')}>{copy.later}</Button></Tooltip>
        </Footer>
      }>
      {req.message ? <p data-elicitation-message className="whitespace-pre-wrap wrap-anywhere type-ui text-muted-foreground">{req.message}</p> : null}
      {u.ok ? (
        <div className="mt-2 flex flex-col gap-1">
          <p className="text-xs text-muted-foreground">{copy.urlHost}: <strong data-elicitation-host className="font-medium text-foreground">{u.host}</strong></p>
          {/* The full address, as text only: it is not a link, so nothing can open it by accident. */}
          <p data-elicitation-url className="rounded-md border border-well-border bg-well px-3 py-2 type-code wrap-anywhere text-well-foreground">
            {rest[0]}<mark className="bg-transparent font-medium text-foreground">{u.host}</mark>{rest.slice(1).join(u.host)}
          </p>
          {u.unusual ? <p role="alert" className="text-xs text-muted-foreground"><TriangleAlert aria-hidden className="mr-1 inline size-icon-sm align-text-bottom" />{copy.urlWarnIdn}</p> : null}
        </div>
      ) : <p role="alert" className="mt-2 text-sm text-danger-text">{copy.badUrl}</p>}
      <p className="mt-2 text-xs text-muted-foreground">{copy.urlConsent}</p>
      <StoppedNote sessionId={permission.sessionId} />
    </CardShell>
  );
}
