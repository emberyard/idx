import { friendlyRpc } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';

/** A failed call in a plain sentence. The raw words stay behind Details when they differ. */
export function RpcNote({ raw, testID = 'chat-error' }: { raw: string; testID?: string }) {
  const said = friendlyRpc(raw);
  return (
    <div className="error-text" role="alert" data-testid={testID}>
      {said.text}
      {said.detail !== said.text ? <details><summary>{PHONE_CHAT_V2.copy.details}</summary><span data-testid={`${testID}-raw`}>{raw}</span></details> : null}
    </div>
  );
}
