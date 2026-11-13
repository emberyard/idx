export { LinkError } from './errors.ts';
export { equalBytes } from './bytes.ts';
export { macId } from './id.ts';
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
} from './keys.ts';
export { LINK_PROLOGUE, startHandshake, type Handshake, type HandshakeOptions, type PatternName, type StaticDh } from './noise.ts';
export { webCryptoStaticDh } from './webcrypto.ts';
export {
  MAX_TRANSPORT_PLAINTEXT,
  REKEY_EVERY_MESSAGES,
  REKEY_EVERY_MS,
  type Transport,
} from './transport.ts';
export { fingerprintWords } from './words.ts';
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
} from './qr.ts';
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
} from './challenge.ts';
