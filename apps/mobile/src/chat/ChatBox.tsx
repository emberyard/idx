import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef, type RefObject } from 'react';
import { StyleSheet, View, type TextInput } from 'react-native';
import { rpcReason, voiceStatusWords, type Connection, type OutgoingMessage, type SendDelivery } from '@idx/phone-core';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { joinVoiceText } from '@idx/protocol/config-voice';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { useDraft } from '../drafts';
import { useApp } from '../store';
import { sendHaptic, tapHaptic } from '../haptic';
import { sendMessage, useOutgoing } from '../sender';
import { useShotFocus } from '../shotFixture';
import { TYPE, useTheme } from '../theme';
import { MenuSheet, T, type MenuItem } from '../kit';
import { useBoxFocus } from './boxFocus';
import { addToDraft, noteBoxTop } from './ChatThread';
import { AttachSheet, AttachStrip } from './AttachParts';
import { agentReadsImages, ATTACH, pickers, useHeldPictures } from './attach';
import { Composer, type ComposerChip } from './Composer';
import { RpcNote } from './RpcNote';
import { loadSpeech, sendStraightAway, useMacVoice, useVoiceNote } from './voice';
import { VoiceMic, VoiceNotice, VoiceRow } from './VoiceNote';

const A = PHONE_REMOTE.app;
const CN = PHONE_NATIVE.chat;
const S = PHONE_WORK.copy.send;
/** The model and the mode live in "This chat"; the pill draws no chips. */
const NO_CHIPS: readonly ComposerChip[] = [];
const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** What the thread asks of the box: an unsent message goes back into it. */
export interface ChatBoxApi { putBack: (m: OutgoingMessage) => void }

/**
 * Ticket 1899: the message box of the open chat. It holds the draft, the pictures and the voice note itself, so a letter typed here draws nothing else.
 * Send hands the message to the app's one sender and empties the box in the same frame; the sender puts the pictures on the Mac and says how it went
 * under the bubble. A message it did not take stays here with the reason.
 */
export const ChatBox = memo(function ChatBox({ id, conn, kind, online, working, error, onError, onOptions, api }: {
  id: string; conn: Connection; kind: string | undefined; online: boolean; working: boolean;
  /** A call that failed in this chat, in the Mac's words. */ error: string | null; onError: (raw: string | null) => void;
  /** "This chat". */ onOptions: () => void; api: RefObject<ChatBoxApi | null>;
}) {
  const { c } = useTheme();
  const [text, setText] = useDraft(id);
  const pictures = useHeldPictures({ key: id });
  const [adding, setAdding] = useState(false);
  const waits = useOutgoing(id).items.length > 0;
  /** Why the last Send was not taken. Gone with the next letter. */
  const [refused, setRefused] = useState<string | null>(null);
  const autoFocus = useShotFocus((x) => x.focus);

  const { add } = pictures;
  useEffect(() => {
    api.current = {
      putBack: (m) => {
        if (m.text) addToDraft(id, m.text);
        // The size is read again when the picture is prepared.
        if (m.pictures.length > 0) void add(m.pictures.map((p) => ({ uri: p.uri, width: 0, height: 0 })));
      },
    };
    return () => { api.current = null; };
  }, [api, id, add]);

  const type = useCallback((t: string) => { setText(t); setRefused(null); }, [setText]);
  const send = (delivery?: SendDelivery) => {
    const ready = pictures.items.filter((p) => p.status === 'ready');
    // A picture that failed would be left behind: the strip says which, and it is removed first.
    if ((!text.trim() && ready.length === 0) || pictures.busy || pictures.failed) return;
    onError(null);
    const r = sendMessage(id, { text, pictures: ready.map((p) => ({ uri: p.uri })), ...(delivery ? { delivery } : {}) });
    if (!r.ok) { setRefused(r.message || null); return; }
    sendHaptic();
    setRefused(null);
    setText('');
    pictures.clear();
  };

  // ticket 1904: while it works a tap waits its turn; holding Send offers the two other ways.
  const [ways, setWays] = useState(false);
  const canCut = working && online;
  const wayItems: MenuItem[] = [
    { id: 'now', title: S.now, detail: S.nowHelp, icon: 'arrow-up', testID: 'send-now', onPress: () => send('now') },
    { id: 'redirect', title: S.stop, detail: S.stopHelp, icon: 'stop', testID: 'send-stop', onPress: () => send('redirect') },
  ];
  // Reply in the verdict card, or a line picked in Changes: the keyboard comes up here.
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const wanted = useBoxFocus((x) => x.id === id);
  const front = useApp((x) => (x.route.name === 'chat' ? x.route.id === id : x.route.name !== 'changes'));
  useEffect(() => {
    if (!wanted || !front) return;
    useBoxFocus.setState({ id: null });
    input.current?.focus();
  }, [wanted, front]);

  // IDX-1247: voice notes. Apple's speech on this iPhone first; the Mac turns the recording into text when the iPhone could not.
  const speech = useMemo(() => loadSpeech(), []);
  const macVoice = useMacVoice(() => conn.call('voice.status', {}));
  const typed = useRef(text);
  typed.current = text;
  /** Another chat was opened on top of this one (it stays mounted underneath). */
  const under = useApp((x) => x.route.name === 'chat' && x.route.id !== id);
  const voice = useVoiceNote({
    speech,
    keep: id,
    call: (m, p, opts) => conn.call(m, p, opts),
    macReady: async () => {
      const r = await conn.call('voice.status', {});
      return r.ready ? { ready: true } : { ready: false, message: voiceStatusWords(r.reason) };
    },
    onText: (said, left) => {
      // Never sent by itself once this chat is not in front, or when a picture is attached (the words belong with it).
      if (!left && !under && pictures.items.length === 0 && sendStraightAway() && !typed.current.trim() && online && sendMessage(id, { text: said }).ok) { sendHaptic(); return; }
      setText((cur) => joinVoiceText(cur, said));
    },
  });

  const { finish } = voice;
  // A note being recorded is finished into this chat's draft: its microphone is not on the screen any more.
  useEffect(() => { if (under) finish(); }, [under, finish]);

  const picked = async (get: () => Promise<Parameters<typeof add>[0]>) => {
    try { const got = await get(); if (got.length > 0) void add(got); } catch (e) { pictures.setNotice(rpcReason(words(e)).text); }
  };
  const fromLibrary = () => void picked(() => pickers.current.library(ATTACH.max - pictures.items.length));
  const fromCamera = () => void picked(async () => { const got = await pickers.current.camera(); return got ? [got] : []; });

  // ONE line above the text: the voice note first, then a message that was not taken, a call that failed, then offline.
  const notice = voice.st.phase === 'error' || (voice.st.phase === 'idle' && voice.st.wrote) ? <VoiceNotice v={voice} />
    : refused ? <T style={[TYPE.meta, { color: c['danger-text'] }]} accessibilityRole="alert" testID="send-refused">{refused}</T>
    : error ? <RpcNote raw={error} />
    // A message that waits says so itself.
    : !online && !waits ? <T style={[TYPE.meta, { color: c['ink-2'] }]} testID="offline-reason">{CN.offline}</T>
    : null;

  // IDX-1343 (pictures build only): where the box starts, to check that a request card ends above it.
  const at = useRef<ComponentRef<typeof View>>(null);
  const measure = () => { if (process.env.EXPO_PUBLIC_PHONE_SHOTS === '1') at.current?.measureInWindow((_x, y) => noteBoxTop(y)); };

  return (
    <View ref={at} onLayout={measure} style={st.box}>
      <Composer compact inputRef={input} autoFocus={autoFocus} value={text} onChangeText={type} placeholder={A.messagePlaceholder}
        onSend={() => send()} onHoldSend={canCut ? () => { tapHaptic(); setWays(true); } : undefined} sendEnabled={(!!text.trim() || pictures.count > 0) && !pictures.busy && !pictures.failed} sendLabel={A.send} sendHint={online ? undefined : CN.offline}
        optionsLabel={CN.options} onOptions={() => setAdding(true)} chips={NO_CHIPS}
        attachments={<AttachStrip items={pictures.items} notice={pictures.notice} onRemove={pictures.remove} />}
        micSlot={macVoice === false && !speech ? undefined : <VoiceMic v={voice} />}
        voice={voice.st.phase === 'recording' || voice.st.phase === 'working' ? <VoiceRow v={voice} /> : undefined}
        notice={notice} />
      <AttachSheet visible={adding} onClose={() => setAdding(false)} reads={agentReadsImages(kind)} atMax={pictures.items.length >= ATTACH.max} onLibrary={fromLibrary} onCamera={fromCamera} onOptions={onOptions} />
      <MenuSheet visible={ways} onClose={() => setWays(false)} title={S.hold} items={wayItems} testID="send-ways" />
    </View>
  );
});

const st = StyleSheet.create({ box: { flexShrink: 0 } });
