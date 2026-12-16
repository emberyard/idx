const hasNul = (buf: Uint8Array, sniff = 8192): boolean => { const n = Math.min(buf.length, sniff); for (let i = 0; i < n; i++) if (buf[i] === 0) return true; return false }

export type TextCharset = 'utf8' | 'utf16le' | 'utf16be' | 'latin1'
export type Decoded = { binary: true } | { binary: false; text: string; charset: TextCharset }

const SNIFF = 4096

/** Zero bytes at even / odd offsets of the first `n` bytes: UTF-16 text of mostly ASCII has them on one parity only. */
function zeroParity(buf: Uint8Array, n: number): { even: number; odd: number; pairs: number } {
  let even = 0, odd = 0
  for (let i = 0; i + 1 < n; i += 2) { if (buf[i] === 0) even++; if (buf[i + 1] === 0) odd++ }
  return { even, odd, pairs: Math.floor(n / 2) }
}

/** UTF-16 without a BOM: one byte of each pair is NUL for most of the text and the other is (almost) never NUL. */
function sniffUtf16(buf: Uint8Array): 'utf16le' | 'utf16be' | null {
  const n = Math.min(buf.length, SNIFF)
  if (n < 8) return null
  const z = zeroParity(buf, n)
  if (z.pairs === 0) return null
  if (z.odd / z.pairs >= 0.3 && z.even / z.pairs < 0.02) return 'utf16le'
  if (z.even / z.pairs >= 0.3 && z.odd / z.pairs < 0.02) return 'utf16be'
  return null
}

function swapPairs(buf: Uint8Array): Uint8Array {
  const out = new Uint8Array(buf.length - (buf.length % 2))
  for (let i = 0; i + 1 < buf.length; i += 2) { out[i] = buf[i + 1]!; out[i + 1] = buf[i]! }
  return out
}

/**
 * Bytes to text (ticket 1781). A BOM or the UTF-16 zero-byte pattern is decoded as UTF-16 (never called binary); a NUL anywhere else is
 * binary; valid UTF-8 is UTF-8; anything else falls back to Windows-1252 so Latin-1 text reads instead of showing replacement marks.
 * `partial` = the bytes are only the start of a longer file, so a character cut at the end is not an error.
 */
export function decodeText(buf: Uint8Array, partial = false): Decoded {
  const stream = partial
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { binary: false, charset: 'utf8', text: new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(3), { stream }) }
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { binary: false, charset: 'utf16le', text: new TextDecoder('utf-16le').decode(buf.subarray(2), { stream }) }
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return { binary: false, charset: 'utf16be', text: new TextDecoder('utf-16le').decode(swapPairs(buf.subarray(2)), { stream }) }
  }
  const guess = sniffUtf16(buf)
  if (guess === 'utf16le') return { binary: false, charset: guess, text: new TextDecoder('utf-16le').decode(buf, { stream }) }
  if (guess === 'utf16be') return { binary: false, charset: guess, text: new TextDecoder('utf-16le').decode(swapPairs(buf), { stream }) }
  if (hasNul(buf)) return { binary: true }
  try {
    return { binary: false, charset: 'utf8', text: new TextDecoder('utf-8', { fatal: true }).decode(buf, { stream }) }
  } catch {
    return { binary: false, charset: 'latin1', text: new TextDecoder('windows-1252').decode(buf) }
  }
}
