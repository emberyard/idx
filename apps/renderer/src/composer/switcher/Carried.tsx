import { CLI_MARK, MODEL_SWITCHER } from '#config';
import { CHAT_SURFACE } from '@idx/protocol/config-chatstd';
import { ThreadMarker } from '../../chat/ThreadMarker';
import { useActions, useIdx } from '../../store/context';
import { TextLink } from '../../ui';
import { modelLabel } from '../models';
import type { ModelInfo } from '../../host/rpc';
import { givenLines, type CarriedParts } from './carry';

const C = MODEL_SWITCHER.copy;
const NO_MODELS: readonly ModelInfo[] = [];
const nameOfKind = (kind: string): string => CLI_MARK.names[kind as keyof typeof CLI_MARK.names] ?? kind;

/**
 * One divider where a chat went on in another model. The words are the picker's name for that model.
 * Pressing it shows what was passed along. Nothing is drawn until the message that carried it is sent.
 */
export function CarriedMarker({ sessionId, parts, images = [] }: { sessionId: string; parts: CarriedParts; images?: readonly string[] }) {
  const actions = useActions();
  const kind = useIdx((s) => s.sessions[sessionId]?.kind ?? '');
  const model = useIdx((s) => s.sessions[sessionId]?.model ?? null);
  const models = useIdx((s) => (s.modelsAccount === s.sessions[sessionId]?.profileId ? s.models : NO_MODELS));
  const parentProject = useIdx((s) => s.sessions[parts.parentId]?.projectId ?? null);
  const answered = useIdx((s) => {
    for (const m of s.messages[sessionId] ?? []) {
      const u = m.parts.find((p) => p.type === 'usage') as { model?: string } | undefined;
      if (u?.model) return u.model;
    }
    return null;
  });
  const fallback = answered ? modelLabel(answered, models) : (model ? modelLabel(model, models) : nameOfKind(kind));
  const name = parts.toModel ?? fallback;
  const label = CHAT_SURFACE.switched(name);
  const lines = givenLines(parts.pack, images);
  return (
    <ThreadMarker kind="handoff" label={label} foldId={`${sessionId}:handoff`}
      data={{ 'data-carried-marker': '', 'data-continued': label }}>
      <div className="flex w-full flex-col gap-2">
        {parentProject ? (
          <div className="flex flex-wrap items-center justify-center gap-x-3">
            <TextLink onClick={() => void actions.openChat(parentProject, parts.parentId)}>{C.marker.open}</TextLink>
          </div>
        ) : null}
        {lines.length > 0 ? (
          <div data-carried-pack aria-label={C.marker.show}
            className="flex max-h-[calc(var(--idx-size-spacing)*100)] w-full flex-col gap-1 overflow-y-auto text-left type-small whitespace-pre-wrap text-muted-foreground">
            {lines.map((line, i) => <div key={i}>{line}</div>)}
          </div>
        ) : null}
      </div>
    </ThreadMarker>
  );
}
