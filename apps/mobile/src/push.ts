import { Alert, AppState, Platform } from 'react-native';
import * as Application from 'expo-application';
import * as Notifications from 'expo-notifications';
import { allowStep, badgeCount, has } from '@idx/phone-core';
import { UNITS } from '@idx/protocol/config';
import { PHONE_ALERTS, PHONE_APNS, type PhoneAlertCategory } from '@idx/protocol/config-phone-alerts';
import { alertCategoryOf } from '@idx/protocol/phone-alert-rule';
import type { PhoneApnsSubscription } from '@idx/protocol/schemas';
import { bindTurnOnAlerts, useAlertSetup, type AlertSetup } from './alertSetup';
import { openAnswer, useAnswer } from './answer';
import { stillAsks, tierOf } from './chat/Approval';
import { draftOf, setDraft } from './drafts';
import { allowSentHaptic, denyHaptic, sendHaptic } from './haptic';
import { cameFromAlert } from './links';
import { liveConnection } from './live';
import { openReview } from './review';
import { pendingAllows, sendAnswer } from './safeAllow';
import { sendMessage } from './sender';
import { go, useApp } from './store';

/**
 * Ticket 1899: iPhone alerts. The Mac sends them straight to Apple; this file registers the iPhone with the Mac, names the buttons and
 * carries out what was pressed. An answer goes through the app's one answer queue (same guard, device check and approvals log), for
 * exactly the request the alert was about, and only after that request was read again; a reply goes through the one outbox.
 */
const A = PHONE_ALERTS.actions;
const C = PHONE_ALERTS.copy;

const say = (setup: AlertSetup): void => useAlertSetup.setState({ setup });

const button = (identifier: string, buttonTitle: string, options: Notifications.NotificationAction['options'] = {}): Notifications.NotificationAction =>
  ({ identifier, buttonTitle, options: { opensAppToForeground: true, ...options } });
const DENY = button(A.deny, C.deny, { isDestructive: true });
/** Allow asks for Face ID or the passcode first. A question, a plan and a form have no buttons: they are answered on the sheet. */
const BUTTONS: Readonly<Record<PhoneAlertCategory, readonly Notifications.NotificationAction[]>> = {
  approval: [button(A.allow, C.allow, { isAuthenticationRequired: true }), DENY],
  review: [button(A.review, C.review), DENY],
  question: [],
  finished: [{ ...button(A.reply, C.reply), textInput: { submitButtonTitle: C.replySend, placeholder: C.replyPlaceholder } }],
};

// ---- registering this iPhone ------------------------------------------------------------------------------------------

let lastToken: string | null = null;
/** Apple's token for this app on this iPhone, and which of Apple's services knows it. Null = not one of the apps the Mac sends to. */
async function subscription(): Promise<PhoneApnsSubscription | null> {
  const topic = PHONE_APNS.topics.find((t) => t === Application.applicationId);
  if (!topic) return null;
  const token = await Notifications.getDevicePushTokenAsync();
  const env = await Application.getIosPushNotificationServiceEnvironmentAsync();
  // A simulator names no service and its tokens belong to the sandbox.
  const sandbox = env === 'development' || (env === null && (await Application.getIosApplicationReleaseTypeAsync()) === Application.ApplicationReleaseType.SIMULATOR);
  lastToken = String(token.data).toLowerCase();
  return { token: lastToken, topic, env: sandbox ? 'sandbox' : 'production' };
}

/** The registration the Mac was last given in this run (a new token, or another Mac, is sent again). */
let told: string | null = null;
let running: Promise<void> | null = null;

/** Asks the Mac whether it can send, the iPhone whether it may show, and registers when both say yes. `ask` = the person pressed Turn on. */
export function refreshAlerts(ask = false): Promise<void> {
  running ??= setUp(ask).catch(() => say('failed')).finally(() => { running = null; });
  return running;
}

async function setUp(ask: boolean): Promise<void> {
  const conn = liveConnection();
  const { conn: state, compat } = useApp.getState();
  if (Platform.OS !== 'ios' || !conn || state !== 'online') return;
  if (!has(compat, PHONE_APNS.featureId)) return say('oldMac');
  const mac = await conn.call('phone.alerts.apns.get', { deviceId: 'self' });
  if (!mac.ready) { told = null; return say('noKey'); }
  let may = await Notifications.getPermissionsAsync();
  // The iPhone shows its question once, the first time the Mac can send. After a No only iOS Settings can change it.
  if (!may.granted && may.canAskAgain && (ask || may.ios?.status === Notifications.IosAuthorizationStatus.NOT_DETERMINED)) {
    may = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowBadge: true, allowSound: true } });
  }
  if (!may.granted) {
    say(may.canAskAgain ? 'ask' : 'blocked');
    // Turned off in iOS Settings: the Mac stops sending what this iPhone would not show.
    told = null;
    if (mac.subscribed) await conn.call('phone.alerts.apns.unsubscribe', { deviceId: 'self' }).catch(() => undefined);
    return;
  }
  const sub = await subscription();
  if (!sub) return say('failed');
  const mark = JSON.stringify([mac.deviceId, sub]);
  if (!mac.subscribed || told !== mark) {
    const now = await conn.call('phone.alerts.apns.subscribe', { deviceId: 'self', subscription: sub });
    if (!now.subscribed) return say(now.ready ? 'failed' : 'noKey');
    told = mark;
  }
  say('on');
}

// ---- what was pressed -------------------------------------------------------------------------------------------------

interface Pressed { action: string; kind: string; sessionId: string; permissionId: string | null; text: string }

/** An alert's own fields are the Mac's; anything of another shape opens nothing. */
export function pressedOf(r: Notifications.NotificationResponse): Pressed | null {
  const d = r.notification.request.content.data as { kind?: unknown; sessionId?: unknown; permissionId?: unknown } | null | undefined;
  if (typeof d?.sessionId !== 'string' || d.sessionId === '') return null;
  return { action: r.actionIdentifier, kind: typeof d.kind === 'string' ? d.kind : '', sessionId: d.sessionId, permissionId: typeof d.permissionId === 'string' ? d.permissionId : null, text: r.userText?.trim() ?? '' };
}

/** Resolves once `test` holds for the app's state, or false after `ms`. */
function until(test: () => boolean, ms: number): Promise<boolean> {
  if (test()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const done = (ok: boolean): void => { clearTimeout(timer); off(); resolve(ok); };
    const timer = setTimeout(() => done(false), ms);
    const off = useApp.subscribe(() => { if (test()) done(true); });
  });
}
const screensUp = (): boolean => useApp.getState().nativeChrome && liveConnection() !== null;
const ready = (): Promise<boolean> => until(screensUp, PHONE_ALERTS.waitForAppMs);
const showsChat = (id: string): boolean => { const { route } = useApp.getState(); return route.name === 'chat' && route.id === id; };

function openChat(id: string): void {
  if (!showsChat(id)) go({ name: 'chat', id });
}
/** The answer sheet, over the Work list (or over that very chat when it is the one on screen). */
function openSheet(id: string): void {
  if (!showsChat(id)) go({ name: 'inbox' });
  openAnswer(id);
}

/** The alert itself was tapped, or Review: a request and a failure open the answer sheet, a finished chat opens as a result to review, anything else its chat. */
async function open(p: Pressed, at: number): Promise<void> {
  if (!(await ready())) return;
  if (p.kind === 'approval') return openSheet(p.sessionId);
  if (p.kind === 'finished') return openReview(p.sessionId);
  if (p.kind !== 'failed') return openChat(p.sessionId);
  if (!showsChat(p.sessionId)) go({ name: 'inbox' });
  // The sheet reads the failure from the lists: with the ones from before the alert it would say that nothing waits.
  const failed = (): boolean => useApp.getState().attention.some((a) => a.sessionId === p.sessionId && a.kind === 'error');
  await until(() => failed() || (useApp.getState().homeAt ?? 0) >= at, PHONE_ALERTS.waitForMacMs);
  // He has gone on to something else meanwhile.
  if (useAnswer.getState().chatId !== null || !(showsChat(p.sessionId) || useApp.getState().route.name === 'inbox')) return;
  openAnswer(p.sessionId);
}

/**
 * Allow or Deny, through the app's one answer queue: kept while the Mac is away, sent once, and each try reads the request again first and
 * answers only that one. Allow is given only to a request that may still have the button. A low-risk one gets the same Undo time as in the list.
 */
async function answer(p: Pressed & { permissionId: string }): Promise<void> {
  const conn = (await ready()) ? liveConnection() : null;
  if (!conn) { Alert.alert(C.notSentTitle, C.noMac); return; }
  const { sessionId, permissionId } = p;
  if (!showsChat(sessionId)) go({ name: 'inbox' });
  if (p.action === A.deny) {
    denyHaptic();
    sendAnswer(conn, { sessionId, permissionId, decision: 'deny' });
    return;
  }
  const page = (await until(() => useApp.getState().conn === 'online', PHONE_ALERTS.waitForMacMs))
    ? await conn.call('session.messages', { id: sessionId, limit: 1 }, { timeoutMs: PHONE_ALERTS.waitForMacMs }).catch(() => null) : null;
  // The Mac was removed on this iPhone meanwhile.
  if (liveConnection() !== conn) return;
  if (!page) { sendAnswer(conn, { sessionId, permissionId, decision: 'allow' }, (now) => alertCategoryOf(now) === 'approval'); return; }
  const now = page.pendingPermissions.find((x) => x.id === permissionId && !x.resolvedAs);
  // Answered already, or it has to be read now: the sheet says so, or shows what waits instead. Nothing is sent.
  if (!now || alertCategoryOf(now) !== 'approval') { openSheet(sessionId); return; }
  if (allowStep(tierOf(now), true) !== 'undo') {
    allowSentHaptic();
    sendAnswer(conn, { sessionId, permissionId, decision: 'allow' }, stillAsks(now));
    return;
  }
  // The Undo store compares the request with the one this phone holds.
  useApp.setState((s) => ({ waiting: { ...s.waiting, [sessionId]: now } }));
  pendingAllows.pressAllow(permissionId, sessionId);
}

async function reply(p: Pressed): Promise<void> {
  // The connection exists once this Mac's saved messages and drafts are open (App.tsx). Before that a new message would be overwritten by them.
  if (!(await until(() => liveConnection() !== null, PHONE_ALERTS.waitForAppMs))) { Alert.alert(C.replyKeptTitle, p.text); return; }
  const sent = sendMessage(p.sessionId, { text: p.text });
  if (sent.ok) sendHaptic();
  else {
    // Not taken: the words go into the chat's message box, after anything already typed there.
    setDraft(p.sessionId, [draftOf(p.sessionId), p.text].filter(Boolean).join('\n'));
    Alert.alert(C.replyKeptTitle, C.replyKept);
  }
  if (await ready()) openChat(p.sessionId);
}

/** Presses already carried out. The one that opened the app reaches it twice (at launch and through the listener). */
const handled = new Set<string>();
function onPressed(r: Notifications.NotificationResponse | null): void {
  if (!r) return;
  // Alerts of one chat share an identifier (a newer one takes the older one's place), so the time is part of the name.
  const id = `${r.notification.request.identifier}|${r.notification.date}|${r.actionIdentifier}`;
  Notifications.clearLastNotificationResponse();
  if (handled.has(id)) return;
  handled.add(id);
  const p = pressedOf(r);
  if (!p) return;
  cameFromAlert();
  if (p.action === A.reply && p.text !== '') void reply(p);
  else if ((p.action === A.allow || p.action === A.deny) && p.permissionId !== null) void answer({ ...p, permissionId: p.permissionId });
  else void open(p, Date.now());
}

/** What each kind of alert waits on: once that is over, here or on the Mac, the alert is taken off the lock screen, so nobody is asked twice. */
const ASKS: Readonly<Record<string, readonly string[]>> = { approval: ['permission', 'question'], failed: ['error'], finished: ['done'] };
/** `at` = when the list of waiting chats was true: an alert newer than that may be about one it does not have yet. */
async function clearDealtWith(at: number): Promise<void> {
  const { attention } = useApp.getState();
  for (const n of await Notifications.getPresentedNotificationsAsync()) {
    const d = n.request.content.data as { kind?: unknown; sessionId?: unknown } | null;
    const asks = typeof d?.kind === 'string' ? ASKS[d.kind] : undefined;
    // iOS gives seconds.
    if (!asks || n.date * UNITS.secondMs > at || attention.some((a) => a.sessionId === d?.sessionId && asks.includes(a.kind))) continue;
    await Notifications.dismissNotificationAsync(n.request.identifier);
  }
}

// ---- start --------------------------------------------------------------------------------------------------------------

/** One set at a time: the package reads what is there, adds one and writes it all back, so sets written together overwrite each other (seen on the simulator: an alert without its buttons). */
async function setButtons(): Promise<void> {
  for (const [id, actions] of Object.entries(BUTTONS)) await Notifications.setNotificationCategoryAsync(id, [...actions]).catch(() => undefined);
}

let started = false;
/** Once, before the first screen: a press that opened the app must find the listener. */
export function startPush(): void {
  if (started || Platform.OS !== 'ios') return;
  started = true;
  bindTurnOnAlerts(() => { void refreshAlerts(true); });
  Notifications.setNotificationHandler({
    handleNotification: (n) => {
      // In the app an alert is a banner too, except for the chat on screen or on the answer sheet, which already shows what it says.
      const id = (n.request.content.data as { sessionId?: unknown } | null)?.sessionId;
      const here = typeof id === 'string' && (showsChat(id) || useAnswer.getState().chatId === id);
      return Promise.resolve({ shouldShowBanner: !here, shouldShowList: !here, shouldPlaySound: false, shouldSetBadge: true });
    },
  });
  void setButtons();
  Notifications.addNotificationResponseReceivedListener(onPressed);
  onPressed(Notifications.getLastNotificationResponse());
  // Asking for the token fires this too, so only a token that is new since then is sent to the Mac again.
  Notifications.addPushTokenListener((t) => { if (!running && String(t.data).toLowerCase() !== lastToken) void refreshAlerts(); });
  AppState.addEventListener('change', (st) => { if (st === 'active') void refreshAlerts(); });
  let badge: number | null = null;
  useApp.subscribe((s, was) => {
    if (s.conn === 'online' && s.compat && (was.conn !== 'online' || !was.compat)) void refreshAlerts();
    // The Mac was removed on this iPhone: Apple is told to drop the token, so an unreachable Mac cannot keep alerting it.
    if ((was.hosts?.length ?? 0) > 0 && s.hosts?.length === 0) {
      told = null;
      badge = null;
      say('checking');
      void Notifications.unregisterForNotificationsAsync().catch(() => undefined);
      void Notifications.setBadgeCountAsync(0).catch(() => undefined);
      return;
    }
    if (s.homeLoaded && s.conn === 'online' && (s.attention !== was.attention || s.homeAt !== was.homeAt)) {
      void clearDealtWith(s.homeAt !== was.homeAt && s.homeAt !== null ? s.homeAt : Date.now()).catch(() => undefined);
    }
    if (!s.homeLoaded || s.conn !== 'online' || (s.attention === was.attention && s.snoozes === was.snoozes && s.sessions === was.sessions && s.conn === was.conn)) return;
    const n = badgeCount(s);
    if (n === badge) return;
    badge = n;
    void Notifications.setBadgeCountAsync(n).catch(() => undefined);
  });
}
