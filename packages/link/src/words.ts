import { BIP39_ENGLISH } from './bip39-english.ts';
import { fail } from './errors.ts';

/**
 * Four words from the handshake hash.
 * The spec says "4 words derived from the handshake hash" and does not name the list or the bit slice.
 * This takes the first 44 bits, most significant bit first, as four 11-bit indexes into the BIP-39 English list.
 */
export function fingerprintWords(handshakeHash: Uint8Array): readonly [string, string, string, string] {
  if (handshakeHash.length !== 32) fail('malformed');
  let acc = 0n;
  for (let i = 0; i < 6; i++) acc = (acc << 8n) | BigInt(handshakeHash[i] ?? 0);
  acc >>= 4n;
  const words: string[] = [];
  for (let i = 0; i < 4; i++) {
    const idx = Number((acc >> BigInt(33 - 11 * i)) & 0x7ffn);
    const word = BIP39_ENGLISH[idx];
    if (!word) fail('malformed');
    words.push(word);
  }
  return [words[0]!, words[1]!, words[2]!, words[3]!];
}
