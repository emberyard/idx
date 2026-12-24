import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { HIT, RADIUS, SPACE, TYPE, useTheme } from '../theme';
import { Icon, Loader, MenuSheet, Press, T, type MenuItem } from '../kit';
import { ATTACH, type AttachItem } from './attach';

/** The pictures on the message, as removable thumbnails above the text. A failed one shows its red edge and the Mac's words under the row. */
export function AttachStrip({ items, notice, onRemove }: { items: readonly AttachItem[]; notice: string | null; onRemove: (key: string) => void }) {
  const { c } = useTheme();
  if (items.length === 0 && !notice) return null;
  const failed = items.find((i) => i.status === 'error');
  return (
    <View style={st.wrap} testID="attach-strip">
      {items.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.row} keyboardShouldPersistTaps="handled">
          {items.map((it, i) => (
            <View key={it.key} style={st.cell}>
              <Image source={{ uri: it.uri }} style={[st.thumb, { backgroundColor: c.fill, borderColor: it.status === 'error' ? c.danger : 'transparent' }]} testID={`attach-thumb-${i}`} accessibilityLabel={`Picture ${i + 1}`} />
              {it.status === 'working' ? <View style={[st.over, { backgroundColor: c.scrim }]} testID={`attach-working-${i}`}><Loader size="tiny" /></View> : null}
              <Press onPress={() => onRemove(it.key)} testID={`attach-remove-${i}`} label={ATTACH.copy.remove} hitSlop={SPACE.sm} style={[st.x, { backgroundColor: c.lift, borderColor: c.rim }]}>
                <Icon name="close" color={c['foreground-strong']} size={SPACE.md} />
              </Press>
            </View>
          ))}
        </ScrollView>
      ) : null}
      {failed?.error || notice ? <T style={[TYPE.meta, st.note, { color: c['danger-text'] }]} accessibilityRole="alert" testID="attach-error">{failed?.error ? ATTACH.copy.failed(items.indexOf(failed) + 1, failed.error) : notice}</T> : null}
    </View>
  );
}

/** The "+" in the chat: Photo library and Take photo, then the chat's own options under a hairline. A chat on an agent that cannot read pictures dims both photo rows and says why. */
export function AttachSheet({ visible, onClose, reads, onLibrary, onCamera, onOptions, atMax }: { visible: boolean; onClose: () => void; reads: boolean; onLibrary: () => void; onCamera: () => void; /** Left out on New chat, whose own choices are the chips above the box. */ onOptions?: () => void; atMax: boolean }) {
  const off = !reads || atMax;
  const why = !reads ? ATTACH.copy.noImages : atMax ? ATTACH.copy.tooMany(ATTACH.max) : undefined;
  const items: MenuItem[] = [
    { id: 'library', title: ATTACH.copy.library, icon: 'photo', disabled: off, ...(why ? { detail: why } : {}), onPress: onLibrary, testID: 'attach-library' },
    { id: 'camera', title: ATTACH.copy.camera, icon: 'camera', disabled: off, ...(why ? { detail: why } : {}), onPress: onCamera, testID: 'attach-camera' },
    ...(onOptions ? [{ id: 'options', title: ATTACH.copy.options, icon: 'gear' as const, onPress: onOptions, testID: 'attach-options' }] : []),
  ];
  return <MenuSheet visible={visible} onClose={onClose} items={items} testID="attach-sheet" />;
}

const THUMB = HIT + SPACE.md;
const st = StyleSheet.create({
  wrap: { paddingTop: SPACE.sm },
  row: { gap: SPACE.sm, paddingHorizontal: SPACE.md, paddingTop: SPACE.xs },
  cell: { width: THUMB, height: THUMB },
  thumb: { width: THUMB, height: THUMB, borderRadius: RADIUS.code + SPACE.xs, borderWidth: SPACE.xs / 2 },
  over: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center', borderRadius: RADIUS.code + SPACE.xs, },
  x: { position: 'absolute', top: -SPACE.xs, right: -SPACE.xs, width: SPACE.lg + SPACE.xs, height: SPACE.lg + SPACE.xs, borderRadius: SPACE.md, borderWidth: SPACE.xs / 4, alignItems: 'center', justifyContent: 'center' },
  note: { paddingHorizontal: SPACE.md, paddingTop: SPACE.xs },
});
