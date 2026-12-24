import { Alert, AppState, Platform } from 'react-native';
import * as Application from 'expo-application';
import * as Notifications from 'expo-notifications';
import { badgeCount, firstPending, has } from '@idx/phone-core';
import { PHONE_ALERTS, PHONE_APNS, type PhoneAlertCategory } from '@idx/protocol/config-phone-alerts';
import { alertCategoryOf } from '@idx/protocol/phone-alert-rule';
import type { PhoneApnsSubscription } from '@idx/protocol/schemas';
import { bindTurnOnAlerts, useAlertSetup, type AlertSetup } from './alertSetup';
import { draftOf, setDraft } from './drafts';
import { denyHaptic, sendHaptic } from './haptic';
import { liveConnection } from './live';
import { denyFromInbox, type PhoneConnection } from './net';
import { pendingAllows } from './safeAllow';
import { sendMessage } from './sender';
import { go, useApp } from './store';

/**
 * Ticket 1899: iPhone alerts. The Mac sends them straight to Apple; this file registers the iPhone with the Mac, names the buttons and
 * carries out what was pressed. An answer goes over the same paired connection as one pressed in the app (same guard, device check and
 * approvals log), for exactly the request the alert was about, and only after that request was read again.
 */
const A = PHONE_ALERTS.actions;
const C = PHONE_ALERTS.copy;

const say = (setup: AlertSetup): void => useAlertSetup.setState({ setup });

const button = (identifier: string, buttonTitle: string, options: Notifications.NotificationAction['options'] = {}): Notifications.NotificationAction =>
  ({ identifier, buttonTitle, options: { opensAppToForeground: true, ...options } });
const DENY = button(A.deny, C.deny, { isDestructive: true });
/** Allow asks for Face ID or the passcode first. A question, a plan and a form have no buttons: they are answered in the chat. */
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

interface Pressed { action: string; sessionId: string; permissionId: string | null; text: string }

/** An alert's own fields are the Mac's; anything of another shape opens nothing. */
export function pressedOf(r: Notifications.NotificationResponse): Pressed | null {
  const d = r.notification.request.content.data as { sessionId?: unknown; permissionId?: unknown } | null | undefined;
  if (typeof d?.sessionId !== 'string' || d.sessionId === '') return null;
  return { action: r.actionIdentifier, sessionId: d.sessionId, permissionId: typeof d.permissionId === 'string' ? d.permissionId : null, text: r.userText?.trim() ?? '' };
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
const online = (): boolean => screensUp() && useApp.getState().conn === 'online';

async function openChat(id: string): Promise<void> {
  if (!(await until(screensUp, PHONE_ALERTS.waitForMacMs))) return;
  const { route } = useApp.getState();
  if (route.name !== 'chat' || route.id !== id) go({ name: 'chat', id });
}

/** Allows armed from an alert: leaving the app during the Undo time sends them, since the app may not run again for hours. */
const armed = new Set<string>();

/** Allow or Deny. Null = it went (Allow: it goes after the same Undo time as in the app); otherwise the plain reason it did not. */
async function answer(conn: PhoneConnection, p: Pressed & { permissionId: string }): Promise<string | null> {
  const page = await conn.call('session.messages', { id: p.sessionId, limit: 1 }).catch(() => null);
  if (!page) return C.noMac;
  const waiting = firstPending(page.pendingPermissions);
  if (!waiting || waiting.id !== p.permissionId) return C.changed;
  if (p.action === A.deny) {
    denyHaptic();
    return (await denyFromInbox(conn, p.sessionId, p.permissionId)) ? null : C.refused;
  }
  if (alertCategoryOf(waiting) !== 'approval') return C.needsReview;
  armed.add(waiting.id);
  pendingAllows.pressAllow(waiting.id, p.sessionId);
  return null;
}

async function reply(p: Pressed): Promise<void> {
  // The connection exists once this Mac's saved messages and drafts are open (App.tsx). Before that a new message would be overwritten by them.
  if (!(await until(() => liveConnection() !== null, PHONE_ALERTS.waitForMacMs))) { Alert.alert(C.replyKeptTitle, p.text); return; }
  const sent = sendMessage(p.sessionId, { text: p.text });
  if (sent.ok) { sendHaptic(); return; }
  // Not taken: the words go into the chat's message box, after anything already typed there.
  setDraft(p.sessionId, [draftOf(p.sessionId), p.text].filter(Boolean).join('\n'));
  Alert.alert(C.replyKeptTitle, C.replyKept);
}

async function carryOut(p: Pressed): Promise<void> {
  if (p.action === A.reply && p.text !== '') { await reply(p); return openChat(p.sessionId); }
  await openChat(p.sessionId);
  if ((p.action !== A.allow && p.action !== A.deny) || p.permissionId === null) return;
  const conn = (await until(online, PHONE_ALERTS.waitForMacMs)) ? liveConnection() : null;
  const why = conn ? await answer(conn, { ...p, permissionId: p.permissionId }) : C.noMac;
  if (why) Alert.alert(C.notSentTitle, why);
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
  if (p) void carryOut(p);
}

// ---- start --------------------------------------------------------------------------------------------------------------

let started = false;
/** Once, before the first screen: a press that opened the app must find the listener. */
export function startPush(): void {
  if (started || Platform.OS !== 'ios') return;
  started = true;
  bindTurnOnAlerts(() => { void refreshAlerts(true); });
  Notifications.setNotificationHandler({
    handleNotification: (n) => {
      // In the app an alert is a banner too, except for the chat on screen, which already shows what it says.
      const { route } = useApp.getState();
      const here = route.name === 'chat' && route.id === (n.request.content.data as { sessionId?: unknown } | null)?.sessionId;
      return Promise.resolve({ shouldShowBanner: !here, shouldShowList: !here, shouldPlaySound: false, shouldSetBadge: true });
    },
  });
  for (const [id, actions] of Object.entries(BUTTONS)) void Notifications.setNotificationCategoryAsync(id, [...actions]).catch(() => undefined);
  Notifications.addNotificationResponseReceivedListener(onPressed);
  onPressed(Notifications.getLastNotificationResponse());
  // Asking for the token fires this too, so only a token that is new since then is sent to the Mac again.
  Notifications.addPushTokenListener((t) => { if (!running && String(t.data).toLowerCase() !== lastToken) void refreshAlerts(); });
  AppState.addEventListener('change', (st) => {
    if (st === 'active') void refreshAlerts();
    else if (st === 'background') { for (const id of armed) pendingAllows.runNow(id); armed.clear(); }
  });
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
    if (!s.homeLoaded || s.conn !== 'online' || (s.attention === was.attention && s.snoozes === was.snoozes && s.sessions === was.sessions && s.conn === was.conn)) return;
    const n = badgeCount(s);
    if (n === badge) return;
    badge = n;
    void Notifications.setBadgeCountAsync(n).catch(() => undefined);
  });
}
