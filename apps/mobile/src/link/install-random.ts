/**
 * IDX-1185 D16: noble reads `crypto.getRandomValues` and throws when it is missing.
 * This runs before any import of `@idx/link`.
 */
type CryptoLike = { getRandomValues: <T extends ArrayBufferView>(array: T) => T };

export function installOsRandom(): CryptoLike['getRandomValues'] {
  const g = globalThis as { crypto?: CryptoLike };
  if (typeof g.crypto?.getRandomValues === 'function') return g.crypto.getRandomValues.bind(g.crypto);
  let next: CryptoLike['getRandomValues'] | null = null;
  // Node's webcrypto is real in tests. On a phone this require fails and expo-crypto is the OS source.
  try {
    const node = require('node:crypto') as { webcrypto?: CryptoLike };
    const web = node.webcrypto;
    if (web && typeof web.getRandomValues === 'function') next = (array) => web.getRandomValues(array);
  } catch { /* React Native has no node:crypto */ }
  if (!next) {
    try {
      const expo = require('expo-crypto') as { getRandomValues?: CryptoLike['getRandomValues'] };
      const expoFill = expo.getRandomValues;
      if (typeof expoFill === 'function') next = (array) => expoFill(array);
    } catch { /* not installed */ }
  }
  if (!next) throw new Error('No OS random source. Refusing to start Use anywhere.');
  const fill = next;
  const bound: CryptoLike['getRandomValues'] = (array) => fill(array);
  const crypto = g.crypto ?? { getRandomValues: bound };
  crypto.getRandomValues = bound;
  g.crypto = crypto;
  return bound;
}

installOsRandom();
