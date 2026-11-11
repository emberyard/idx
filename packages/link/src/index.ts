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
export { startHandshake, type Handshake, type HandshakeOptions, type PatternName } from './noise.ts';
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
  createQrSlot,
  decodePairingQr,
  encodePairingQr,
  QR_TTL_SEC,
  type PairingQr,
} from './qr.ts';
export {
  createNonceLedger,
  issueStepUp,
  signStepUp,
  STEPUP_DECISIONS,
  STEPUP_TTL_SEC,
  stepUpMessage,
  verifyStepUp,
  type StepUpChallenge,
  type StepUpDecision,
} from './challenge.ts';
