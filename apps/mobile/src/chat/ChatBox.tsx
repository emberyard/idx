import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, useWindowDimensions, View, type TextInput } from 'react-native';
import { boxRow, wordsFitRow, chatLimitView, rpcReason, voiceStatusWords, type Connection, type SendDelivery } from '@idx/phone-core';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_WORK } from '@idx/protocol/config-phone-work';
import { joinVoiceText } from '@idx/protocol/config-voice';
import { PHONE_REMOTE, PHONE_CHAT_V2, permissionModeInfo, sendingCopyFor, WORDS, type PermissionModeId } from '@idx/protocol/config';
import type { Permission } from '@idx/protocol/schemas';
import { PHONE_GRID } from '@idx/tokens';
import { useDraft } from '../drafts';
import { useApp } from '../store';
import { sendHaptic } from '../haptic';
import { sendMessage } from '../sender';
import { useShotFocus } from '../shotFixture';
import { CHROME_SCALE, HAIRLINE, HIT, MAX_SCALE, SPACE, TYPE, useTheme } from '../theme';
import { Chevron, Press, T, TextButton, type MenuItem } from '../kit';
import { askKey, useBoxAnswer } from './boxAnswer';
import { useBoxFocus, useSteady } from './boxFocus';
import { noteBoxTop } from './ChatThread';
import { attachItems, AttachStrip } from './AttachParts';
import { agentReadsImages, ATTACH, pickers, useHeldPictures } from './attach';
import { Composer } from './Composer';
import { RpcNote } from './RpcNote';
import { loadSpeech, sendStraightAway, useMacVoice, useVoiceNote } from './voice';
import { VoiceMic, VoiceNotice, VoiceRow } from './VoiceNote';

const A = PHONE_REMOTE.app;
const CN = PHONE_NATIVE.chat;
const S = PHONE_WORK.copy.send;
const words = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * Ticket 1899: the message box of the open chat. It holds the draft, the pictures and the voice note itself, so a letter typed here draws nothing else.
 * Send hands the message to the app's one sender and empties the box in the same frame; the sender puts the pictures on the Mac and says how it went
 * under the bubble. A message it did not take stays here with the reason.
 */
export const ChatBox = memo(function ChatBox({ id, conn, kind, online, working, error, onError, mode, first, model, onChoose }: {
  id: string; conn: Connection; kind: string | undefined; online: boolean; working: boolean;
  /** A call that failed in this chat, in the Mac's words. */ error: string | null; onError: (raw: string | null) => void;
  /** Ticket 2000: the chat's mode and model, said as words while typing; a tap opens their choices. Absent = the chat is not known yet. */
  mode: PermissionModeId | undefined; /** The request that waits: typed words answer it, and the mode and model step aside for it, except Run without asking. */ first: Permission | undefined; model: string; onChoose: (page: 'mode' | 'model') => void;
}) {
  const { c } = useTheme();
  const [text, setText] = useDraft(id);
  const pictures = useHeldPictures({ key: id });
  /** Why the last Send was not taken. Gone with the next letter. */
  const [refused, setRefused] = useState<string | null>(null);
  const autoFocus = useShotFocus((x) => x.focus);

  const { add } = pictures;
  const typingHere = useCallback((on: boolean) => useBoxFocus.setState((x) => ({ typing: on ? id : x.typing === id ? null : x.typing })), [id]);
  // A box taken off the screen says nothing about the keyboard any more.
  useEffect(() => () => typingHere(false), [typingHere]);

  const type = useCallback((t: string) => { setText(t); setRefused(null); }, [setText]);
  // Ticket 2039: what the words do while something waits. Pictures cannot go with an answer: they and their words are a message of their own.
  const waits = useBoxAnswer(id, conn, first, online, text);
  const answer = pictures.items.length === 0 ? waits?.answer ?? null : null;
  const steady = useSteady(`${askKey(first)} ${answer ? answer.label : ''}`);
  const answerIt = () => {
    const said = text.trim();
    if (!answer || !said || !steady()) return;
    onError(null);
    setRefused(null);
    // Emptied first: an answer that cannot go at all puts the words back.
    setText('');
    answer.run(said);
  };
  const send = (delivery?: SendDelivery) => {
    const ready = pictures.items.filter((p) => p.status === 'ready');
    // A picture that failed would be left behind: the strip says which, and it is removed first.
    if ((!text.trim() && ready.length === 0) || pictures.busy || pictures.failed || !steady()) return;
    onError(null);
    const r = sendMessage(id, { text, pictures: ready.map((p) => ({ uri: p.uri })), ...(delivery ? { delivery } : {}) });
    if (!r.ok) { setRefused(r.message || null); return; }
    sendHaptic();
    setRefused(null);
    setText('');
    pictures.clear();
  };

  // ticket 1904: while it works the arrow waits its turn (the empty box says so); the two other ways are on a long press of Send (ticket 2050).
  // "Send now" only where the agent takes it.
  const cut: MenuItem[] | undefined = working && online ? [
    ...(sendingCopyFor(kind).noNow === undefined ? [{ id: 'send-now', title: S.now, detail: S.nowHelp, onPress: () => send('now') }] : []),
    { id: 'send-stop', title: S.stop, detail: S.stopHelp, icon: 'stop' as const, onPress: () => send('redirect') },
  ] : undefined;
  const { width, fontScale } = useWindowDimensions();
  /** Send in words: while something waits it does not simply send. */
  const named = !first || text.trim() === '' ? null : answer?.label ?? WORDS.box.sendAfter;
  const room = { width: width - (PHONE_GRID.edge + HAIRLINE * 2 + SPACE.xs) * 2, fontScale: Math.min(fontScale, MAX_SCALE), target: HIT, gap: SPACE.sm, pad: SPACE.lg };
  const fit = named ? boxRow({ ...room, after: answer ? WORDS.box.sendAfter : '', send: named, padTight: SPACE.md }) : null;
  const usage = useApp((x) => x.accountUsage);
  const session = useApp((x) => x.sessions[id]);
  const reached = chatLimitView(session, usage, Date.now())?.windows.some((w) => w.state === 'reached') ?? false;
  const placeholder = waits?.placeholder ?? (first ? WORDS.box.message : reached ? WORDS.box.limitReached : working ? WORDS.box.sendsNext : WORDS.box.message);
  const hasText = text.trim() !== '';
  // While these words answer the question, Send here is the only button that sends an answer: the card's own would go without them.
  const answers = !!answer && hasText;
  useLayoutEffect(() => {
    if (!answers) return undefined;
    useBoxFocus.setState({ answers: id });
    return () => useBoxFocus.setState((x) => (x.answers === id ? { answers: null } : x));
  }, [answers, id]);
  /** At large text, once there are words, the chat needs the room: mode and model are in "This chat" then. */
  const narrow = hasText && fontScale > PHONE_CHAT.wrapFromScale;
  const modeWord = mode && (!(first || narrow) || permissionModeInfo(mode).dangerous) ? permissionModeInfo(mode) : undefined;
  const modelWord = modeWord && !first && !narrow ? model : undefined;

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
      // While something waits they land in the box: there the button says what they do.
      if (!left && !under && !first && pictures.items.length === 0 && sendStraightAway() && !typed.current.trim() && online && sendMessage(id, { text: said }).ok) { sendHaptic(); return; }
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

  // ONE line above the text: the voice note first, then a message that was not taken, then a call that failed.
  const notice = voice.st.phase === 'error' || (voice.st.phase === 'idle' && voice.st.wrote) ? <VoiceNotice v={voice} />
    : refused ? <T style={[TYPE.meta, { color: c['danger-text'] }]} accessibilityRole="alert" testID="send-refused">{refused}</T>
    : error ? <RpcNote raw={error} />
    // Offline is said once, by the line under the title; a message that waits says so itself.
    : null;

  // IDX-1343 (pictures build only): where the box starts, to check that a request card ends above it.
  const at = useRef<ComponentRef<typeof View>>(null);
  const measure = () => { if (process.env.EXPO_PUBLIC_PHONE_SHOTS === '1') at.current?.measureInWindow((_x, y) => noteBoxTop(y + PHONE_GRID.gap, measure)); };

  return (
    <View ref={at} onLayout={measure} style={st.box}>
      <Composer onTyping={typingHere} inputRef={input} autoFocus={autoFocus} value={text} onChangeText={type} placeholder={placeholder}
        onSend={answer && hasText ? answerIt : () => send()} sendEnabled={(hasText || pictures.count > 0) && !pictures.busy && !pictures.failed}
        sendLabel={named ?? (first ? WORDS.box.sendAfter : A.send)} sendHint={!online ? CN.offline : cut && !first ? WORDS.work.sendsNext : undefined} sendWord={named ? (fit?.tight ? 'tight' : 'wide') : undefined}
        ways={first ? (answer ? [{ id: 'send-after', title: WORDS.box.sendAfter, onPress: () => send() }] : undefined) : cut}
        rowLine={!answers && !!modeWord && !wordsFitRow({ ...room, fontScale: Math.min(fontScale, CHROME_SCALE), words: [modeWord.label, ...(modelWord ? [modelWord] : [])], arrow: SPACE.xs + ARROW, end: named ?? '' })}
        optionsLabel={ATTACH.copy.add} options={fit && !fit.attach ? undefined : attachItems({ reads: agentReadsImages(kind), atMax: pictures.items.length >= ATTACH.max, onLibrary: fromLibrary, onCamera: fromCamera })}
        attachments={<AttachStrip items={pictures.items} notice={pictures.notice} onRemove={pictures.remove} />}
        micSlot={macVoice === false && !speech ? undefined : <VoiceMic v={voice} />}
        voice={voice.st.phase === 'recording' || voice.st.phase === 'working' ? <VoiceRow v={voice} /> : undefined}
        row={answer && hasText ? (!fit?.after ? undefined : <TextButton plain label={WORDS.box.sendAfter} onPress={() => send()} testID="send-after" />)
          : modeWord ? (
            <>
              <Word text={modeWord.label} name={PHONE_CHAT_V2.copy.modeHeading} danger={modeWord.dangerous} onPress={() => onChoose('mode')} testID="box-mode" />
              {modelWord ? <Word text={modelWord} name={PHONE_CHAT_V2.copy.model} onPress={() => onChoose('model')} testID="box-model" /> : null}
            </>
          ) : undefined}
        notice={notice} />
    </View>
  );
});

const ARROW = SPACE.md + SPACE.xs / 2;
/** One word beside the +, with the arrow that says it opens. "Run without asking" is red. Never cut (`wordsFitRow`); whose model it is stands in the header. */
function Word({ text, name, danger, onPress, testID }: { text: string; name: string; danger?: boolean; onPress: () => void; testID: string }) {
  const { c } = useTheme();
  const ink = danger ? c['danger-text'] : c['ink-2'];
  return (
    <Press label={`${name}: ${text}`} onPress={onPress} testID={testID} hitSlop={0} style={st.word}>
      <T style={[TYPE.secondary, st.wordText, { color: ink }]} maxFontSizeMultiplier={CHROME_SCALE} testID={`${testID}-text`}>{text}</T>
      <Chevron color={ink} dir="down" size={ARROW} />
    </Press>
  );
}

const st = StyleSheet.create({
  box: { flexShrink: 0 },
  word: { minHeight: HIT, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs, maxWidth: '100%', flexShrink: 1 },
  wordText: { flexShrink: 1 },
});
