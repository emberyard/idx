import { PRODUCT_NAME } from '@idx/protocol/config';
import { b64url, b64urlAny } from './codec.ts';

export interface PasskeyApi {
  create: (opts: CredentialCreationOptions) => Promise<Credential | null>;
  get: (opts: CredentialRequestOptions) => Promise<Credential | null>;
}

function api(): PasskeyApi {
  const c = navigator.credentials;
  if (!c) throw new Error('passkey');
  return { create: (o) => c.create(o), get: (o) => c.get(o) };
}

function challenge(): Uint8Array<ArrayBuffer> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return bytes as Uint8Array<ArrayBuffer>;
}

/** Registers a platform passkey. Returns its raw id as base64url. */
export async function registerPasskey(name: string, creds: PasskeyApi = api()): Promise<string> {
  const cred = await creds.create({
    publicKey: {
      challenge: challenge(),
      rp: { name: PRODUCT_NAME },
      user: { id: challenge(), name, displayName: name },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      timeout: 60_000,
    },
  });
  if (!cred || cred.type !== 'public-key') throw new Error('passkey');
  return b64url(new Uint8Array((cred as PublicKeyCredential).rawId));
}

/** A successful assertion is the browser step-up. The host still refuses high-risk answers from this path. */
export async function assertPasskey(idB64: string, creds: PasskeyApi = api()): Promise<boolean> {
  const id = b64urlAny(idB64);
  const cred = await creds.get({
    publicKey: {
      challenge: challenge(),
      allowCredentials: [{ type: 'public-key', id: id as BufferSource }],
      userVerification: 'required',
      timeout: 60_000,
    },
  });
  return cred !== null && cred.type === 'public-key';
}
