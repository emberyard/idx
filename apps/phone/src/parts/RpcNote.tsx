import { rpcReason } from '@idx/phone-core';
import { PHONE_CHAT_V2 } from '@idx/protocol/config';
import { Disclosure } from '../kit';

/**
 * A failed call in a plain sentence (IDX-1529: every web phone error goes through this). A refusal the Mac worded itself is shown as
 * written; machine output (schema checks, method names, stacks) becomes the plain sentence, the raw words stay behind Details.
 */
export function RpcNote({ raw, testID = 'chat-error' }: { raw: string; testID?: string }) {
  const said = rpcReason(raw);
  return (
    <div className="error-text" role="alert" data-testid={testID}>
      {said.text}
      {said.detail !== said.text ? <Disclosure summary={PHONE_CHAT_V2.copy.details}><span data-testid={`${testID}-raw`}>{raw}</span></Disclosure> : null}
    </div>
  );
}
