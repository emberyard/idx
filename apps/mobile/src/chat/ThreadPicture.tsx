import { createContext, useContext, useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { previewDataUri, type SessionImageParams, type SessionImageResult } from '@idx/phone-core';
import { PHONE_CHAT } from '@idx/protocol/config-phone-chat';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { RADIUS, TYPE, useTheme } from '../theme';
import { useApp } from '../store';
import { Loader, PictureViewer, Press, T } from '../kit';

/** How a thread asks the Mac for a picture's preview (`session.image`) and which chat it is in. */
export const PictureCtx = createContext<{ sessionId: string; call: (p: SessionImageParams) => Promise<SessionImageResult> } | null>(null);

interface Shape { width: number; height: number }
const cache = new Map<string, { uri: string; shape: Shape | null }>();
const P = PHONE_CHAT.picture;

/** The size of a JPEG, read from the first bytes of its base64 text, so its frame has the right shape before it is drawn. Null = not found there. */
export function jpegSize(base64: string): Shape | null {
  let bin: string | undefined;
  // The engine has it; the app's type library does not list it. Without it the frame takes its shape once the picture has loaded.
  try { bin = (globalThis as { atob?: (s: string) => string }).atob?.(base64.slice(0, HEAD_CHARS)); } catch { return null; }
  if (!bin) return null;
  const head = bin;
  const at = (i: number): number => head.charCodeAt(i);
  if (at(0) !== 0xff || at(1) !== 0xd8) return null;
  let i = 2;
  while (i + 9 < head.length && at(i) === 0xff) {
    const mark = at(i + 1);
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return { height: at(i + 5) * 256 + at(i + 6), width: at(i + 7) * 256 + at(i + 8) };
    i += 2 + at(i + 2) * 256 + at(i + 3);
  }
  return null;
}
/** A whole number of base64 groups: 24 KB of picture, past any profile a preview carries. */
const HEAD_CHARS = 32_768;

/** The picture's own shape, at most 280 pt wide and 320 pt high, never blown up; a sliver still gets a 44 pt target. */
export function pictureFrame(shape: Shape | null): Shape {
  if (!shape || !(shape.width > 0) || !(shape.height > 0)) return { width: P.width, height: Math.round(P.width * 0.75) };
  const scale = Math.min(1, P.width / shape.width, P.maxHeight / shape.height);
  return { width: Math.max(P.minHeight, Math.round(shape.width * scale)), height: Math.max(P.minHeight, Math.round(shape.height * scale)) };
}

/**
 * Ticket 1899: it keeps its shape (280 pt wide, at most 320 pt high; it was cropped to 240 x 180).
 * IDX-1113: a picture in the chat (one you sent, one sent from the Mac, one the agent made), drawn from the Mac's 1024 px preview. Tap = full screen,
 * pinch = zoom. A Mac that cannot serve previews (older than 0.1.91) keeps the old line "Picture on the Mac: name".
 */
export function ThreadPicture({ messageId, index, name, align = 'flex-start' }: { messageId: string; index: number; name: string; align?: 'flex-start' | 'flex-end' }) {
  const { c } = useTheme();
  const ctx = useContext(PictureCtx);
  const key = ctx ? `${ctx.sessionId}:${messageId}:${index}` : '';
  const [got, setGot] = useState(() => cache.get(key) ?? null);
  const uri = got?.uri ?? null;
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  // A chat opened from the phone's own copy has no Mac to ask yet: the picture is asked for again when it is back.
  const online = useApp((x) => x.conn === 'online');
  useEffect(() => {
    if (!ctx || uri) return;
    let live = true;
    setFailed(false);
    ctx.call({ id: ctx.sessionId, messageId, index }).then((r) => {
      const next = { uri: previewDataUri(r), shape: jpegSize(r.data) };
      cache.set(key, next);
      if (live) setGot(next);
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [ctx, key, messageId, index, uri, online]);
  if (failed || !ctx) return <T style={[TYPE.secondary, { color: c['ink-2'], alignSelf: align }]} testID={`picture-note-${messageId}-${index}`}>{PHONE_NATIVE.chat.pictureOnMac(name)}</T>;
  return (
    <View style={{ alignSelf: align }}>
      <Press onPress={() => uri && setOpen(true)} testID={`chat-picture-${messageId}-${index}`} label={`Picture: ${name}`} hitSlop={0} style={[st.frame, pictureFrame(got?.shape ?? null), { backgroundColor: c.fill }]}>
        {uri ? <Image source={{ uri }} style={st.img} resizeMode="contain" onLoad={(e) => { const s = (e.nativeEvent as { source?: Shape } | undefined)?.source; if (!got?.shape && s && s.width > 0) { const next = { uri, shape: { width: s.width, height: s.height } }; cache.set(key, next); setGot(next); } }} /> : <Loader size="small" />}
      </Press>
      <PictureViewer uri={open ? uri : null} onClose={() => setOpen(false)} />
    </View>
  );
}

const st = StyleSheet.create({
  frame: { maxWidth: '100%', borderRadius: RADIUS.card, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  img: { width: '100%', height: '100%' },
});
