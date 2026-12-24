/**
 * ticket 1164 (wave 3 kit, lane K0): the phone vocabulary, once. The phones (the iPhone app and the phone web app) read their state words, group headings, risk levels and
 * button words from here, so the two can never say "Failed" in one place and "Stopped with an error" in another. This file ONLY re-exports strings that already
 * exist in `PHONE_V2`, `PHONE_NATIVE`, `PHONE_WEB`, `PHONE_REMOTE`, `ATTENTION_STATE`, `CHAT_PILL` and `APPROVAL_FLOW`; it adds no text of its own and changes none
 * (the `drop` list below is the words that must NOT appear, kept as data for the parity tests of lanes K4 and K5).
 *
 * A word that exists on one surface only stays in that surface's own file, tagged in a comment there: `native_only` (the iPhone app) or `web_only` (the browser
 * app); the words-parity tests read those tags. Words the phone vocabulary plan lists but no surface says yet (`Allow all safe (N)`, `Review changes`) are
 * not here: adding text is the phone lane's job, not the kit core's.
 */
import { APPROVAL_FLOW } from './config-approval-card.js';
import { PHONE_NATIVE } from './config-phone-native.js';
import { PHONE_V2 } from './config-phone-v2.js';
import { PHONE_WEB } from './config-phone-web.js';
import { ATTENTION_STATE, CHAT_PILL, PHONE_REMOTE, PUT_AWAY } from './config.js';

const app = PHONE_REMOTE.app;
const newChat = PHONE_REMOTE.v2.newChat;

export const PHONE_WORDS = {
  /** The status chip, in the order a list reads them (`WIDGETS.statusChip.states` in @idx/tokens). */
  state: {
    needs_you: ATTENTION_STATE.states.needs_you.word,
    running: CHAT_PILL.label.working,
    failed: CHAT_PILL.label.error,
    done: CHAT_PILL.label.done,
    snoozed: ATTENTION_STATE.states.snoozed.word,
    new_reply: ATTENTION_STATE.states.new_reply.word,
  },
  /** The Inbox sections. */
  groups: {
    needs: ATTENTION_STATE.states.needs_you.word,
    working: CHAT_PILL.label.working,
    doneToday: PHONE_WEB.copy.doneToday,
  },
  /** The risk chip, one word per level of `WIDGETS.riskChip.levels`. */
  risk: {
    safe: APPROVAL_FLOW.copy.risk.low,
    caution: APPROVAL_FLOW.copy.risk.medium,
    serious: APPROVAL_FLOW.copy.risk.high,
    question: APPROVAL_FLOW.copy.risk.question,
    plan: APPROVAL_FLOW.copy.risk.plan,
    unrated: APPROVAL_FLOW.copy.risk.unknown,
  },
  /** A tablet (768 px and up) shows the chat list beside the open chat: the line over an empty detail pane. */
  tablet: { pick: 'Pick a chat from the Inbox.' },
  /** Buttons: the approval card, the Inbox row, the composer and the Mac card. */
  buttons: {
    allow: APPROVAL_FLOW.copy.allow,
    deny: APPROVAL_FLOW.copy.deny,
    review: PHONE_NATIVE.needs.review,
    hold: PHONE_NATIVE.approval.hold,
    later: PHONE_V2.copy.later,
    undo: PHONE_V2.copy.undo,
    answer: PHONE_NATIVE.needs.answer,
    sendAnswer: app.sendAnswer,
    approvePlan: app.approvePlan,
    keepPlanning: app.keepPlanning,
    stop: app.stop,
    send: app.send,
    start: newChat.start,
    reply: PHONE_REMOTE.v2.result.actionReply,
    tryAgain: PHONE_NATIVE.mac.retry,
    askFix: PHONE_WEB.copy.runError.askFix,
    pairAgain: PHONE_NATIVE.mac.pairAgain,
  },
  /** Ticket 1943: hide a chat until it replies (never called Archive: an archived chat does not come back by itself), for the iPhone app. */
  later: {
    action: PHONE_V2.copy.later,
    back: 'Show now',
    row: (n: number): string => `Later \u00b7 ${n}`,
    untilReply: PUT_AWAY.copy.untilReply,
    undo: PHONE_V2.copy.undoLater,
    failed: PHONE_V2.copy.laterFailed,
  },
  /** Words the phones must not say (`phone.json` vocabulary): use the word in `PHONE_WORDS` instead. The parity tests fail on a literal copy. */
  drop: ['Not now', 'Running', 'Stopped with an error', 'Asked for you', 'Start chat'],
} as const;
