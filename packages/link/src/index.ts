export { LinkError } from './errors.js';
export { b64urlDecode, b64urlEncode, equalBytes } from './bytes.js';
export { macId } from './id.js';
export {
  derivePsk,
  generateEd25519,
  generateX25519,
  pairingTicket,
  PSK_INFO,
  relayChallengeMessage,
  signRelayChallenge,
  ticketsEqual,
  verifyRelayChallenge,
  x25519Public,
  type KeyPair,
  type RandomBytes,
} from './keys.js';
export { LINK_PROLOGUE, startHandshake, type Handshake, type HandshakeOptions, type PatternName } from './noise.js';
export {
  MAX_TRANSPORT_PLAINTEXT,
  REKEY_EVERY_MESSAGES,
  REKEY_EVERY_MS,
  type Transport,
} from './transport.js';
export { fingerprintWords } from './words.js';
export {
  assertQrFresh,
  createPairingQr,
  createPairingOffer,
  createQrSlot,
  decodePairingQr,
  encodePairingQr,
  PAIRING_MAX_ATTEMPTS,
  QR_TTL_SEC,
  type PairingOffer,
  type PairingQr,
} from './qr.js';
export {
  actionDigest,
  createNonceLedger,
  issueStepUp,
  readStepUpMessage,
  signStepUp,
  STEPUP_DECISIONS,
  STEPUP_TTL_SEC,
  stepUpMessage,
  verifyStepUp,
  type NonceLedger,
  type StepUpChallenge,
  type StepUpDecision,
} from './challenge.js';
