import { ACCOUNT_CAPABILITIES, ACCOUNT_KIND_INFO, ACCOUNT_WIZARD, CAPABILITY_COPY, CAPABILITY_IDS, CAPABILITY_LABELS, type AccountKindId, type CapabilityId, type CapabilityState } from '#config';
import { useState } from 'react';
import { cn } from '../lib/cn';

type Choice = (typeof ACCOUNT_WIZARD.choices)[number];
const W = ACCOUNT_WIZARD.copy;

/** The wizard choice a kind belongs to (the default kind of the first choice when it is in none). */
export const choiceOfKind = (kind: AccountKindId): Choice => ACCOUNT_WIZARD.choices.find((c) => (c.kinds as readonly AccountKindId[]).includes(kind)) ?? ACCOUNT_WIZARD.choices[0]!;

/**
 * One cell of the comparison: a choice with several kinds (the cloud ones) shows a state only when the kinds that know agree, else "Depends".
 * Pure, so it is tested against the capability table.
 */
export function compareCell(choice: Pick<Choice, 'kinds'>, id: CapabilityId): { state: CapabilityState | 'varies'; text: string } {
  // A kind whose cell is "unknown" never decides for the others (the custom gateway); only when all are unknown does it read so.
  const all = choice.kinds.map((k) => ACCOUNT_CAPABILITIES[k].capabilities[id].state);
  const known = all.filter((s) => s !== 'unknown');
  const states = new Set(known.length > 0 ? known : all);
  if (states.size > 1) return { state: 'varies', text: W.varies };
  const state = [...states][0]!;
  return { state, text: state === 'yes' ? W.yes : state === 'no' ? W.no : state === 'unknown' ? W.unknown : W.needsCheck };
}

export function compareBilling(choice: Pick<Choice, 'kinds'>): string {
  const b = new Set(choice.kinds.map((k) => ACCOUNT_CAPABILITIES[k].billing));
  return b.size === 1 ? CAPABILITY_COPY.billing[[...b][0]!] : W.varies;
}

export const signInText = (choice: Pick<Choice, 'signIn'>): string => (choice.signIn === 'browser' ? W.browserYes : choice.signIn === 'none' ? W.browserNo : W.browserOutside);

/** Step 1 of the Add account wizard: six plain choices, each saying what it is, what it costs and where its sign-in happens. */
export function WizardChoices({ kind, onPick }: { kind: AccountKindId; onPick(choice: Choice): void }) {
  const current = choiceOfKind(kind);
  return (
    <div role="radiogroup" aria-label={W.chooseHeading} data-testid="wizard-choices" className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
      {ACCOUNT_WIZARD.choices.map((c) => {
        const on = c.id === current.id;
        const metered = c.kinds.every((k) => ACCOUNT_KIND_INFO[k].metered);
        return (
          <button key={c.id} type="button" role="radio" aria-checked={on} data-choice={c.id} onClick={() => onPick(c)}
            className={cn('flex min-w-0 flex-col gap-0.5 rounded-md border px-2.5 py-2 text-left text-xs', on ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent')}>
            <span className="text-foreground">{c.title}</span>
            <span className="text-muted-foreground">{c.pitch}</span>
            <span className="text-2xs text-muted-foreground">{metered ? CAPABILITY_COPY.billing['per-token'] : compareBilling(c)} · {signInText(c)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** The sign-in sentence and any warning of the chosen kind, plus a closed comparison table of all six. */
export function WizardNotes({ kind }: { kind: AccountKindId }) {
  const [open, setOpen] = useState(false);
  const c = choiceOfKind(kind);
  return (
    <div className="flex flex-col gap-1.5 text-xs">
      <p data-testid="wizard-signin" className="text-muted-foreground">{c.signInText}</p>
      {'warn' in c && c.warn ? <p data-testid="wizard-warn" role="note" className="text-warning-foreground">{c.warn}</p> : null}
      <button type="button" aria-expanded={open} className="inline-flex h-control-xs items-center self-start text-muted-foreground underline-offset-2 hover:underline" onClick={() => setOpen((v) => !v)}>{W.compareHeading}</button>
      {open ? (
        <div className="overflow-x-auto">
          <table data-testid="wizard-compare" className="w-full border-collapse text-2xs">
            <thead>
              <tr><th className="p-1 text-left font-normal text-muted-foreground" />{ACCOUNT_WIZARD.choices.map((x) => <th key={x.id} scope="col" className={cn('p-1 text-left font-normal', x.id === c.id ? 'text-foreground' : 'text-muted-foreground')}>{x.title}</th>)}</tr>
            </thead>
            <tbody>
              <tr><th scope="row" className="p-1 text-left font-normal text-muted-foreground">{W.billingRow}</th>{ACCOUNT_WIZARD.choices.map((x) => <td key={x.id} className="p-1">{compareBilling(x)}</td>)}</tr>
              <tr><th scope="row" className="p-1 text-left font-normal text-muted-foreground">{W.signInRow}</th>{ACCOUNT_WIZARD.choices.map((x) => <td key={x.id} className="p-1">{signInText(x)}</td>)}</tr>
              {CAPABILITY_IDS.map((id) => (
                <tr key={id} data-capability={id}><th scope="row" className="p-1 text-left font-normal text-muted-foreground">{CAPABILITY_LABELS[id].label}</th>
                  {ACCOUNT_WIZARD.choices.map((x) => { const cell = compareCell(x, id); return <td key={x.id} data-state={cell.state} className={cell.state === 'no' ? 'p-1 text-muted-foreground' : 'p-1'}>{cell.text}</td>; })}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}

/** For a choice with several kinds (cloud), which one. */
export function kindsOf(kind: AccountKindId): readonly AccountKindId[] { return choiceOfKind(kind).kinds.length > 1 ? choiceOfKind(kind).kinds : []; }
export const kindOptionLabel = (k: AccountKindId): string => W.kindLabel[k] ?? ACCOUNT_KIND_INFO[k].label;
