import { useState } from 'react';
import { View } from 'react-native';
import { friendlyRpc } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { TYPE, useTheme } from '../theme';
import { T, TextButton } from '../kit';

const C = PHONE_CHAT_V2.copy;

/** A failed call in plain words, with the raw text behind Details. */
export function RpcNote({ raw, testID = 'chat-error' }: { raw: string; testID?: string }) {
  const { c } = useTheme();
  const [open, setOpen] = useState(false);
  const mapped = friendlyRpc(raw);
  return (
    <View testID={testID} accessibilityRole="alert">
      <T style={[TYPE.footnote, { color: c['danger-text'] }]}>{mapped.text}</T>
      <TextButton inline expanded={open} label={open ? C.hideDetails : C.details} onPress={() => setOpen((o) => !o)} testID={`${testID}-details`} />
      {open ? <T style={[TYPE.footnote, { color: c['muted-foreground'] }]} testID={`${testID}-raw`}>{mapped.detail}</T> : null}
    </View>
  );
}
