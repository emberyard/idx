import { PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { PHONE_WORDS } from '@idx/protocol/config-phone-words';
import { go, hrefOf, useRoute } from '../app';
import { useAttentionLoad } from '../attention';
import { usePhone } from '../store';
import { Button, ButtonLink } from '../kit';
import { Icon } from '../parts/icons';

const S = PHONE_WEB.copy.split;

/**
 * IDX-1256: the right pane on a tablet or a computer before anything is chosen. It says what the pane is for and offers the next step:
 * the oldest chat that waits on you when there is one, else a new chat. Never an empty field.
 */
export function SplitEmpty() {
  const route = useRoute();
  const load = useAttentionLoad();
  const projects = route.name === 'projects';
  const oldest = load.rows[0];
  const anyChats = usePhone((s) => Object.keys(s.sessions).length > 0);
  // Only the Mac can say nothing needs you: while it is not reachable the pane never claims it.
  const online = usePhone((s) => s.conn === 'online');
  const unpaired = usePhone((s) => s.conn === 'unpaired');
  if (unpaired) {
    // Nothing on this phone works until it pairs again: the pane says so and offers the one way back.
    const M = PHONE_WEB.copy.mac;
    return (
      <main className="split-empty" data-testid="split-empty">
        <div className="split-empty-body">
          <span className="split-empty-mark" aria-hidden><Icon name="mac" /></span>
          <h1>{M.unpaired}</h1>
          <p>{M.unpairedHelp}</p>
          <div className="split-empty-actions"><ButtonLink variant="primary" href="/pair" data-testid="split-pair-again">{PHONE_WORDS.buttons.pairAgain}</ButtonLink></div>
        </div>
      </main>
    );
  }
  return (
    <main className="split-empty" data-testid="split-empty">
      <div className="split-empty-body">
        <span className="split-empty-mark" aria-hidden><Icon name={projects ? 'folder' : 'inbox'} /></span>
        <h1>{projects ? S.pickProject : oldest ? PHONE_WEB.copy.glance(load.rows.length, 0) : anyChats || !online ? S.pickChat : PHONE_REMOTE.app.nothingNeedsYou}</h1>
        <p data-testid="tablet-pick">{projects ? S.pickProjectHint : PHONE_WORDS.tablet.pick}</p>
        <div className="split-empty-actions">
          {!projects && oldest ? <Button variant="primary" data-testid="open-oldest" onClick={() => go({ name: 'chat', id: oldest.session.id })}>{S.openOldest}</Button> : null}
          {projects ? null : <ButtonLink variant={oldest ? 'secondary' : 'primary'} href={hrefOf({ name: 'new-chat', projectId: '' })} data-testid="split-new-chat">{PHONE_WEB.copy.newChat}</ButtonLink>}
        </div>
        {projects ? null : <p className="split-empty-key"><kbd>N</kbd> {PHONE_WEB.copy.newChat}</p>}
      </div>
    </main>
  );
}
