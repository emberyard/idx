import { friendlyRpc } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { Disclosure } from '../kit';

/** A failed call in a plain sentence. The raw words stay behind Details when they differ. */
export function RpcNote({ raw, testID = 'chat-error' }: { raw: string; testID?: string }) {
  const said = friendlyRpc(raw);
  return (
    <div className="error-text" role="alert" data-testid={testID}>
      {said.text}
      {said.detail !== said.text ? <Disclosure summary={PHONE_CHAT_V2.copy.details}><span data-testid={`${testID}-raw`}>{raw}</span></Disclosure> : null}
    </div>
  );
}
