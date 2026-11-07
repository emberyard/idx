import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { friendlyRpc } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { SPACE, TYPE, useTheme } from '../theme';
import { T } from '../ui';

const C = PHONE_CHAT_V2.copy;

/** A failed call in plain words, with the raw text behind Details. */
export function RpcNote({ raw, testID = 'chat-error' }: { raw: string; testID?: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const mapped = friendlyRpc(raw);
  return (
    <View testID={testID} accessibilityRole="alert">
      <T style={[TYPE.footnote, { color: c['error-foreground'] }]}>{mapped.text}</T>
      {mapped.detail !== mapped.text ? (
        <Pressable accessibilityRole="button" onPress={() => setOpen((o) => !o)} testID={`${testID}-details`} hitSlop={SPACE.xs}>
          <T style={[TYPE.footnote, { color: c.link }]}>{open ? C.hideDetails : C.details}</T>
        </Pressable>
      ) : null}
      {open && mapped.detail !== mapped.text ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID={`${testID}-raw`}>{mapped.detail}</T> : null}
    </View>
  );
}
