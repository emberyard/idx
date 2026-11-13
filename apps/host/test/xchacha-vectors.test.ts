import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { hchacha20, sealXChaCha } from '../src/phone/apns-crypt.js';
import { decryptApnsPayload } from '../src/phone/apns.js';
import { b64urlEncode } from '../src/phone/b64url.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../mobile/native-tests');
const vectors = JSON.parse(readFileSync(join(dir, 'xchacha-vectors.json'), 'utf8')) as {
  key: string; nonce: string; plaintext: string; packed: string; subkey: string;
};

describe('shared XChaCha vectors', () => {
  it('matches the bytes the Swift known-answer file checks', () => {
    const key = Buffer.from(vectors.key, 'hex');
    const nonce = Buffer.from(vectors.nonce, 'hex');
    const packed = sealXChaCha(key, Buffer.from(vectors.plaintext, 'utf8'), nonce);
    expect(packed.toString('hex')).toBe(vectors.packed);
    expect(hchacha20(key, nonce.subarray(0, 16)).toString('hex')).toBe(vectors.subkey);
    expect(packed.includes(Buffer.from('idx-secret-preview-UNIQUE'))).toBe(false);
    const swift = readFileSync(join(dir, 'XChaChaKAT.swift'), 'utf8');
    expect(swift.includes(vectors.packed)).toBe(true);
    expect(swift.includes(vectors.subkey)).toBe(true);
    const opened = decryptApnsPayload(b64urlEncode(packed), key);
    expect(opened?.title).toBe('Yard');
    expect(opened?.commandPreview).toContain('idx-secret-preview-UNIQUE');
    expect(decryptApnsPayload(b64urlEncode(packed), Buffer.alloc(32))).toBeNull();
  });
});
