import { createContext, useContext, useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { previewDataUri, type SessionImageParams, type SessionImageResult } from '@idx/phone-core';
import { PHONE_NATIVE } from '@idx/protocol/config-phone-native';
import { RADIUS, TYPE, useTheme } from '../theme';
import { Loader, PictureViewer, Press, T } from '../kit';

/** How a thread asks the Mac for a picture's preview (`session.image`) and which chat it is in. */
export const PictureCtx = createContext<{ sessionId: string; call: (p: SessionImageParams) => Promise<SessionImageResult> } | null>(null);

const cache = new Map<string, string>();

/**
 * IDX-1113: a picture in the chat (one you sent, one sent from the Mac, one the agent made), drawn from the Mac's 1024 px preview. Tap = full screen,
 * pinch = zoom. A Mac that cannot serve previews (older than 0.1.91) keeps the old line "Picture on the Mac: name".
 */
export function ThreadPicture({ messageId, index, name, align = 'flex-start' }: { messageId: string; index: number; name: string; align?: 'flex-start' | 'flex-end' }) {
  const { c } = useTheme();
  const ctx = useContext(PictureCtx);
  const key = ctx ? `${ctx.sessionId}:${messageId}:${index}` : '';
  const [uri, setUri] = useState<string | null>(() => cache.get(key) ?? null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!ctx || uri) return;
    let live = true;
    ctx.call({ id: ctx.sessionId, messageId, index }).then((r) => { const u = previewDataUri(r); cache.set(key, u); if (live) setUri(u); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [ctx, key, messageId, index, uri]);
  if (failed || !ctx) return <T style={[TYPE.secondary, { color: c['ink-2'], alignSelf: align }]} testID={`picture-note-${messageId}-${index}`}>{PHONE_NATIVE.chat.pictureOnMac(name)}</T>;
  return (
    <View style={{ alignSelf: align }}>
      <Press onPress={() => uri && setOpen(true)} testID={`thread-picture-${messageId}-${index}`} label={`Picture: ${name}`} hitSlop={0} style={[st.frame, { backgroundColor: c.fill }]}>
        {uri ? <Image source={{ uri }} style={st.img} resizeMode="cover" /> : <Loader size="small" />}
      </Press>
      <PictureViewer uri={open ? uri : null} onClose={() => setOpen(false)} />
    </View>
  );
}

const st = StyleSheet.create({
  frame: { width: 240, height: 180, borderRadius: RADIUS.bubble, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  img: { width: '100%', height: '100%' },
});
