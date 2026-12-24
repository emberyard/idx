import { FINDINGS } from '@idx/protocol/config-findings';
import { CircleCheck } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../lib/cn';
import { useIdxStore } from '../store/context';
import { Badge, Button, Check, EmptyState, Tooltip } from '../ui';
import { useChatLinks } from './ChatLinks';
import { type Finding, findingPlace, findingsHead, fixRequest } from './findings';

const C = FINDINGS.copy;
/** A finding already dealt with starts unticked. */
const open = (f: Finding): boolean => f.outcome === undefined || f.outcome === 'skipped';

function Place({ f }: { f: Finding }) {
  const links = useChatLinks();
  const place = findingPlace(f);
  if (!links) return <span className="min-w-0 truncate type-code-inline text-muted-foreground">{place}</span>;
  const abs = f.file.startsWith('/') ? findingPlace(f) : `${links.root}/${place}`;
  return (
    <Button look="text" variant="quiet" size="sm" data-finding-open={place} onClick={(e) => links.openFile(abs, { other: e.metaKey, by: e.detail === 0 ? 'keyboard' : 'mouse' })}
      className="-ml-2 min-w-0 max-w-full justify-start type-code-inline font-normal text-muted-foreground">
      <span className="min-w-0 truncate">{place}</span>
    </Button>
  );
}

/** ticket 1888: a code review's findings (Claude's `ReportFindings`). The button only fills the message box. */
export function FindingsList({ findings }: { findings: readonly Finding[] }) {
  const store = useIdxStore();
  const [picked, setPicked] = useState<ReadonlyMap<number, boolean>>(new Map());
  const isPicked = (f: Finding, i: number): boolean => picked.get(i) ?? open(f);
  const chosen = findings.filter(isPicked);
  const ask = (): void => {
    store.setState((s) => ({ composerFocus: s.composerFocus + 1, composerInsert: { text: fixRequest(chosen), nonce: (s.composerInsert?.nonce ?? 0) + 1 } }));
  };
  if (findings.length === 0) return <div data-findings="0"><EmptyState compact icon={CircleCheck} title={C.none} /></div>;
  // With every finding already reported as dealt with there is nothing to ask for, so no ticks and no button.
  const askable = findings.some(open);
  return (
    <div data-findings={findings.length} className="flex min-w-0 flex-col gap-2">
      <p className="text-sm font-medium text-foreground">{findingsHead(findings)}</p>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border">
        {findings.map((f, i) => (
          <li key={i} data-finding={findingPlace(f)} className="flex min-w-0 items-start gap-2 px-3 py-2">
            {askable ? <Check aria-label={C.choose(f.title)} checked={isPicked(f, i)} onChange={(e) => { const on = e.target.checked; setPicked((p) => new Map(p).set(i, on)); }} /> : null}
            <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
              <div className="flex w-full min-w-0 items-start gap-2">
                <p className="min-w-0 flex-1 text-sm text-foreground wrap-anywhere">{f.title}</p>
                {f.severity ? <Badge className={cn('shrink-0', f.severity !== 'important' && 'text-muted-foreground')}>{C.label[f.severity]}</Badge> : null}
                {f.outcome ? <span data-outcome={f.outcome} className="shrink-0 text-xs text-muted-foreground">{C.outcome[f.outcome]}</span> : null}
              </div>
              <Place f={f} />
              {f.failure ? <Tooltip label={f.failure}><p className="line-clamp-2 text-xs text-muted-foreground wrap-anywhere">{f.failure}</p></Tooltip> : null}
            </div>
          </li>
        ))}
      </ul>
      {askable ? <Button size="sm" data-findings-ask disabled={chosen.length === 0} onClick={ask} className="self-start">{C.ask}</Button> : null}
    </div>
  );
}
