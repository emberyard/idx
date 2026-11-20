import { CLI_MARK, MODEL_SWITCHER } from '#config';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useActions, useIdx, useIdxStore } from '../../store/context';
import { Button, IconButton, TextLink, Tooltip } from '../../ui';
import { modelLabel } from '../models';
import { tokensText } from './switcherModel';
import type { CarriedParts } from './carry';

const C = MODEL_SWITCHER.copy;

/**
 * ticket 1266: the inline mark where a chat continues from another agent's chat: "Continued in <agent> · <model>", where it came from,
 * and the carried conversation folded under it (word for word, readable, never sent twice). The earlier chat opens from here.
 */
export function CarriedMarker({ sessionId, parts }: { sessionId: string; parts: CarriedParts }) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const actions = useActions();
  const kind = useIdx((s) => s.sessions[sessionId]?.kind ?? '');
  const model = useIdx((s) => s.sessions[sessionId]?.model ?? null);
  const models = useIdx((s) => s.models);
  const parentProject = useIdx((s) => s.sessions[parts.parentId]?.projectId ?? null);
  const cli = CLI_MARK.names[kind as keyof typeof CLI_MARK.names] ?? kind;
  return (
    <div data-carried-marker className="flex flex-col items-center gap-1 py-2">
      <div className="flex w-full items-center gap-3 type-meta text-muted-foreground">
        <span aria-hidden className="h-px flex-1 bg-border" />
        <span data-continued className="shrink-0 font-medium text-foreground">{C.marker.continued(cli, modelLabel(model, models))}</span>
        <span aria-hidden className="h-px flex-1 bg-border" />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-2 type-meta text-muted-foreground">
        <span>{C.marker.from(parts.title, parts.cli)} · {C.marker.sizes(parts.exchanges, parts.listed)}</span>
        <Button size="sm" variant="quiet" aria-expanded={open} aria-controls={open ? panel : undefined} onClick={() => setOpen(!open)}>
          {open ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}{open ? C.marker.hide : C.marker.show}
        </Button>
        {parentProject ? <TextLink onClick={() => void actions.openChat(parentProject, parts.parentId)}>{C.marker.open}</TextLink> : null}
      </div>
      {open ? (
        <pre id={panel} data-carried-pack aria-label={C.marker.show}
          className="max-h-[calc(var(--idx-size-spacing)*100)] w-full overflow-y-auto whitespace-pre-wrap wrap-anywhere rounded-lg border border-border p-3 type-code text-muted-foreground">{parts.pack}</pre>
      ) : null}
    </div>
  );
}

/** Above a draft's box: the conversation that will ride on its first message, with a way to drop it. */
export function CarryChip({ projectId }: { projectId: string | null }) {
  const store = useIdxStore();
  const carry = useIdx((s) => (s.forkPending && s.forkPending.projectId === projectId ? s.forkPending.carry : undefined));
  if (!carry) return null;
  const text = `${C.marker.from(carry.title, store.getState().sessions[store.getState().forkPending?.parentId ?? '']?.kind ? carryCli(store.getState().sessions[store.getState().forkPending!.parentId]!.kind) : carry.cli)} · ${C.marker.sizes(carry.turns, carry.omitted)} · ${tokensText(carry.chars)}`;
  return (
    <div data-carry-chip className="mb-2 flex min-w-0 items-center gap-2 px-1 type-meta text-muted-foreground">
      <span className="min-w-0 flex-1 truncate"><span className="text-foreground">{C.marker.continued(carry.cli, carry.model ?? '')}</span> · {text}</span>
      <Tooltip label={C.confirm.cancel}>
        <IconButton size="sm" variant="quiet" label={C.confirm.cancel} onClick={() => store.setState({ forkPending: null })}><X /></IconButton>
      </Tooltip>
    </div>
  );
}
const carryCli = (kind: string): string => CLI_MARK.names[kind as keyof typeof CLI_MARK.names] ?? kind;
