/**
 * Round 2 (4 Nov): the native iPhone app's own words for the redesign (Mac card, needs-you cards, serious approvals, honest offline
 * states). Shared ideas keep their old homes (`PHONE_REMOTE`, `PHONE_V2`, `PHONE_CHAT_V2`, `GLOSSARY`); this file holds only what is
 * new, so the phone web app's builder and this one do not edit the same lines. Browser-safe.
 */

import { WORDS } from './config.js';
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export const PHONE_NATIVE = {
  /** The Mac card at the top of the Inbox: what the phone knows about the Mac, never a guess. */
  mac: {
    fallbackName: 'Your Mac',
    connected: 'Connected',
    connecting: 'Connecting…',
    offline: 'Not reachable',
    removed: 'This phone was removed on the Mac',
    lastSeen: (time: string): string => `Last seen ${time}`,
    /** Only when this phone is actually showing saved lists. */
    listsFrom: (time: string): string => `Showing what we saw at ${time}`,
    asleep: 'Is your Mac asleep? Open IDX on it.',
    /** IDX-1682: the Mac is not reachable and this phone has a Tailscale or away address for it: the two usual causes, in one line. */
    awayUnreachable: 'Is Tailscale turned on here, and is the Mac awake?',
    noLists: 'Nothing saved on this phone yet',
    retry: 'Try again',
    pairAgain: 'Pair again',
    openSettings: 'Mac and phone settings',
  },
  inbox: {
    compose: 'New chat',
    /** After a swipe left on a finished chat (IDX-1256). */
    undoArchive: 'Archived. Undo to keep it.',
    settings: 'Settings',
    /** Only said when the Mac answered just now. */
    nothingNeeds: 'Nothing needs you.',
    /** Offline with saved lists: true at that time, maybe not now. */
    nothingNeededAt: (time: string): string => `Nothing needed you at ${time}.`,
    seeResults: 'See finished results',
    offlineTitle: 'Your Mac is not reachable',
    offlineHint: 'Nothing is saved on this phone yet, so there is nothing to show. Your chats appear when the Mac is back.',
    loading: 'Loading what needs you',
    /** One sentence, same ink as every other section. Not a tracked label. */
    needYou: (n: number): string => (n === 1 ? '1 needs you' : `${n} need you`),
    /** Ticket 1375: the page the app opens on. Needs you, then what is running, then what finished; New chat is one tap away at the bottom. */
    title: 'Inbox',
    newChatHint: 'Opens a new chat with the keyboard up. Hold to pick a project.',
    newChatIn: 'New chat in…',
    /** Chats exist, but none moved in the last day (the Recent window). */
    nothingRecent: 'Nothing new in the last day. Older chats are in Projects.',
  },
  /** A needs-you card in the Inbox. */
  needs: {
    review: 'Review',
    answer: 'Answer',
    open: 'Open',
    question: 'Asks you a question',
    plan: 'Has a plan for you to approve',
    form: 'Has a form for you',
    checking: 'Reading the request…',
    /** A chat in a terminal on the Mac that stopped at a prompt: there is no request to read or answer from the phone. */
    terminalPrompt: 'Waiting at a prompt in the terminal on your Mac',
    stopped: 'Failed',
    seriousHint: 'Serious: open it to read the whole command first.',
    moreLines: (n: number): string => `${plural(n, 'more line')}`,
    allowOffline: 'Allow works again when your Mac is back.',
    extra: { reply: 'New reply', checks: 'Checks are failing', send: 'A message did not send' },
  },
  /** The request card in a chat and its sheets. */
  approval: {
    needsYou: 'Needs you',
    command: 'Command',
    showAll: 'Show the whole command',
    showLess: 'Show less',
    /** IDX-1817 N13: questions one at a time, then a review step (like the desktop card). Pick, then press the button; a tap never sends. */
    questionNext: 'Next',
    questionBack: 'Back',
    questionReview: WORDS.question.reviewAnswers,
    questionReviewTitle: 'Your answers',
    questionSendAll: WORDS.box.sendAnswers,
    questionNoAnswer: 'No answer yet',
    /** A form cannot be filled in on the phone: say where it waits. */
    formOnMac: 'This is a form. Fill it in on your Mac; it stays waiting there.',
    seriousTitle: 'Read this before you allow it',
    hold: WORDS.request.hold,
    holding: 'Keep holding…',
    holdHint: 'Press and hold for about a second. Letting go early sends nothing.',
    /** Ticket 2020: under a request's dimmed buttons while the Mac is away. The connection line above already says it is away. */
    answerLater: 'Answer when your Mac is back.',
    offline: 'Your Mac is not reachable. Answer when it is back.',
  },
  /** Ticket 2026: how long Hold to allow is held on the iPhone, in Review (today one press allows there). */
  holdMs: 1000,
  /** After the last request of a chat is answered and another chat still waits (IDX-916): one row offers it, never opens it by itself. */
  next: {
    title: 'Next waiting',
    open: 'Open',
    more: (n: number): string => `${n} more waiting after this`,
  },
  chat: {
    /** The one offline line above the message box. */
    offline: 'Messages you send now wait here and go when the Mac is back.',
    /** IDX-1113: a picture is on the Mac only once it has been put there, so it cannot wait in the outbox. */
    picturesOffline: 'Pictures send when your Mac is reachable. Send the text now, or wait.',
    queued: (n: number): string => `${plural(n, 'message')} waiting to send`,
    modeFallback: 'Mode',
    /** The model chip when the chat has not reported its model (was "Chosen by the CLI"). */
    modelFallback: 'Default model',
    /** The chip when the chat is on the account default: name the agent so "Default model" says which one. */
    modelDefault: (agent: string): string => `Default model · ${agent}`,
    /** IDX-1689: changing the model of a started chat. The Mac checks every pick (own list, not billed); its own refusal sentence is shown as written. */
    modelPick: {
      title: 'Model',
      loading: 'Reading the models this chat\'s agent offers\u2026',
      none: 'No models to choose from. Change it on the Mac.',
      onMac: 'Change the model on the Mac.',
      oldMac: 'Update IDX on your Mac to change the model from here.',
      failed: 'The model was not changed.',
    },
    /** A picture in a chat: the phone cannot fetch it from the Mac yet, so it says where it is. */
    pictureOnMac: (name: string): string => `Picture on the Mac: ${name}`,
    fullScreen: 'Full screen',
    /** Said after Later from the chat's menu. */
    movedLater: 'In Later until it replies.',
    /** The one-line status under the message box: what the chat runs on. */
    runsOn: (model: string, mode: string): string => `${model} · ${mode}`,
  },
  /** IDX-1256 round 2: New chat is one sheet: the message, then four rows (project, agent, model, mode) with their current value. */
  newChat: {
    /** Under Start while it cannot be pressed: what is missing, in one line. */
    needsText: 'Write what it should do, then Start.',
    choose: (what: string): string => `Choose the ${what.toLowerCase()}`,
    account: 'Account',
  },
  /** IDX-2057: the one model sheet and the account and context line beside it. Agent, place and account words are `COMPOSER_PICKERS`. */
  picker: {
    /** New chat's account row when there is one account to speak of. */
    limit: 'Limit',
    search: 'Search agents and models',
    searchModels: 'Search models',
    noFavourites: 'No favourites yet. The star on a model keeps it here.',
    favouritesOldMac: 'Favourites need IDX 0.1.103 on your Mac.',
    starFailed: 'The Mac did not save that. Try again.',
    addStar: (model: string): string => `Add ${model} to favourites`,
    removeStar: (model: string): string => `${model}: remove from favourites`,
    contextHeading: 'This chat\u2019s context',
    contextUsed: (pct: number): string => `${pct}% used`,
    contextSpoken: (pct: number): string => `Context ${pct}% used`,
    contextUpdating: 'Updating after compaction',
    contextNotReported: 'Context not reported yet',
    opens: 'Shows this chat\u2019s context and your limits',
  },
  usage: {
    /** One verdict per account, with the number behind it: "Close to the limit · 19% left of Weekly". */
    verdict: (state: string, left: number, window: string): string => `${state} · ${left}% left of ${window}`,
  },
  settings: {
    about: 'About',
    address: 'Address',
    appearance: 'Appearance',
    /** Short words for the one-row Appearance switch (the long "System default" did not fit a small iPhone). */
    themes: { system: 'System', light: 'Light', dark: 'Dark' },
    /** Said under Appearance while System is chosen, naming the look this phone is using right now. */
    followsPhone: (look: string): string => `Follows this iPhone. It is ${look} right now.`,
    stays: (look: string): string => `Stays ${look} on this iPhone, even when the iPhone changes.`,
    alertsSaveFailed: 'That change did not save. Try again.',
    loading: 'Loading…',
    removeRow: 'Forget this Mac',
    forgetHint: 'Asks you to confirm before this phone forgets the Mac.',
    version: 'Version',
    versionBoth: (v: string): string => `${v} on iPhone and Mac`,
    versionEach: (phone: string, mac: string): string => `${phone} on iPhone \u00b7 ${mac} on Mac`,
    /** Ticket 1819: what Forget this Mac really does. The phone is cleared at once; the Mac is asked to remove it when it can be reached. */
    forgetConfirm: 'This iPhone forgets this Mac and asks the Mac to remove it. If the Mac cannot be reached now, remove this iPhone in IDX Settings, Phone, on the Mac. Pair again to use it.',
    pasteLink: 'Paste the whole link from the Mac into Address. The code fills in.',
    oneMac: 'This iPhone keeps one Mac. Scanning a new code replaces it.',
    pairHow: 'On your Mac, open Settings, then Phone, and show the code.',
    thisApp: (version: string): string => `This app is ${version}.`,
    onThisMac: (version: string): string => `On the Mac: ${version}`,
    needsIdx: (version: string): string => `Needs ${version} or later`,
    onThisPhone: (version: string): string => `On this iPhone: ${version}`,
    macIsOlder: 'The Mac is the older one. Update it, not this app.',
    kindShort: {
      approval: 'Needs you',
      finished: 'Finished',
      failed: 'Failed',
      stopped: 'Stopped',
      supervisor: 'A chat looks stuck',
      limit: 'A usage limit',
      bypass: 'A risky action',
    },
  },
} as const;

/**
 * IDX-1373: what a phone says about itself at pairing and on every connect, so paired phones are told apart ("iPhone 18 Pro Max ·
 * Rahul's iPhone · Nightly build 2611231459"). Every field is optional: a binary without the native parts sends only what JS knows.
 * Untrusted text from the phone: shown, never acted on, cleaned to short printable strings.
 */
export interface PhoneDeviceInfo {
  /** iPhone / iPad (from the interface idiom). */
  kind?: string | undefined;
  /** Marketing model name ("iPhone 18 Pro Max"); only a binary with a device-info module can tell. */
  model?: string | undefined;
  /** The name the owner gave the phone; iOS gives apps a generic "iPhone" without a special entitlement. */
  name?: string | undefined;
  /** iOS version. */
  os?: string | undefined;
  channel?: 'nightly' | 'stable' | undefined;
  /** The app binary's build number (TestFlight build). */
  build?: string | undefined;
  /** The embedded or updated JS build, short. */
  js?: string | undefined;
}

const DEVICE_TEXT_MAX = 40;
/**
 * Invisible or direction-changing characters a label could hide: C0/C1 controls and DEL, soft hyphen (U+00AD), Arabic letter mark
 * (U+061C), Mongolian vowel separator (U+180E), zero-width and direction marks (U+200B-200F), embeddings and overrides (U+202A-202E),
 * isolates (U+2066-2069), deprecated format characters (U+206A-206F), variation selectors (U+FE00-FE0F) and tag characters (U+E0000-E007F).
 */
const INVISIBLE = /[\u{0}-\u{1f}\u{7f}-\u{9f}\u{ad}\u{61c}\u{180e}\u{200b}-\u{200f}\u{202a}-\u{202e}\u{2066}-\u{206f}\u{fe00}-\u{fe0f}\u{e0000}-\u{e007f}]/gu;
/**
 * The longest start of `s` that fits in `max` UTF-16 units (the stored schema's limit) and ends between user-perceived characters, so an
 * emoji or accented letter is never cut in two.
 */
function fitGraphemes(s: string, max: number): string {
  if (s.length <= max) return s;
  const Seg = (Intl as { Segmenter?: typeof Intl.Segmenter }).Segmenter;
  const parts = Seg ? Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(s), (x) => x.segment) : Array.from(s);
  let out = '';
  for (const p of parts) { if (out.length + p.length > max) break; out += p; }
  return out;
}
const cleanText = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined;
  // Printable only (no control, bidi or other invisible characters), one line, short. Ticket 1376 (review 5, H-2, H-4).
  const s = fitGraphemes(v.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim(), DEVICE_TEXT_MAX).trim();
  return s === '' ? undefined : s;
};

/** IDX-1373: the phone's self-description, cleaned; null when it says nothing usable. */
export function cleanDeviceInfo(v: unknown): PhoneDeviceInfo | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const out: PhoneDeviceInfo = {};
  for (const k of ['kind', 'model', 'name', 'os', 'build', 'js'] as const) { const t = cleanText(o[k]); if (t) out[k] = t; }
  if (o.channel === 'nightly' || o.channel === 'stable') out.channel = o.channel;
  return Object.keys(out).length ? out : null;
}

export const PHONE_DEVICE = {
  copy: {
    /** A pairing made before phones said what they are. */
    older: 'iPhone (older pairing)',
    channel: { nightly: 'Nightly', stable: 'IDX app' } as const,
    build: (b: string): string => `build ${b}`,
    os: (v: string): string => `iOS ${v}`,
    /** The phone's own pairing screen. */
    pairedWith: (macs: string): string => `This iPhone is paired with ${macs}.`,
  },
} as const;

/**
 * IDX-1373: one line naming a paired phone: model (or kind), its own name when it is more than generic, the app channel and build.
 * No info = "iPhone (older pairing)".
 */
export function phoneDeviceLabel(info: PhoneDeviceInfo | null | undefined): string {
  if (!info) return PHONE_DEVICE.copy.older;
  const what = info.model ?? info.kind ?? 'iPhone';
  const generic = new Set(['iphone', 'ipad', what.toLowerCase()]);
  const app = info.channel ? `${PHONE_DEVICE.copy.channel[info.channel]}${info.build ? ` ${PHONE_DEVICE.copy.build(info.build)}` : ''}` : info.build ? PHONE_DEVICE.copy.build(info.build) : '';
  return [what, info.name && !generic.has(info.name.toLowerCase()) ? info.name : '', app].filter((x) => x !== '').join(' · ');
}

/**
 * IDX-1373: the name a paired phone is listed under on the Mac. What it said about itself when it did; a pairing that only carries the
 * generic "iPhone" from before is "iPhone (older pairing)"; any other name (the web phone, a name typed by the owner) stays as it is.
 */
export function pairedPhoneName(name: string, device: PhoneDeviceInfo | null | undefined): string {
  if (device) return phoneDeviceLabel(device);
  return name.trim().toLowerCase() === 'iphone' ? PHONE_DEVICE.copy.older : name;
}
