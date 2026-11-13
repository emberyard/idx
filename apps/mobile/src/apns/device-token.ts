/**
 * The piece the APNs lane (`origin/feat/IDX-1185-apns`) calls.
 * `phone.apns.register` and `rememberPushKey` stay on that branch.
 * This file only decides when a native APNs device token may be read, and hands the string to a sink.
 * It never dials Apple or Expo. The native read is `Notifications.getDevicePushTokenAsync()` (SDK 58).
 * `getExpoPushTokenAsync` is the wrong call: it talks to Expo's servers.
 */

export type ApnsPermission = 'granted' | 'denied' | 'undetermined';

/** Fake or real. Tests pass a fake. The app passes `expoDeviceTokenSource()`. */
export type ApnsTokenSource = {
  permission(): Promise<ApnsPermission>;
  request(): Promise<'granted' | 'denied'>;
  /** APNs device token string. Must not perform a network call. */
  token(): Promise<string>;
};

export type ApnsMoment = 'launch' | 'after-pair' | 'token-change';

export type ApnsOfferInput = {
  moment: ApnsMoment;
  paired: boolean;
  useAnywhere: boolean;
  previousToken: string | null;
  source: ApnsTokenSource;
  send: (token: string) => void | Promise<void>;
};

export type ApnsOfferResult = 'skipped' | 'denied' | 'unchanged' | 'sent';

let held: string | null = null;
let sink: (token: string) => void | Promise<void> = (token) => {
  held = token;
};

/** Last token this process read. The APNs branch compares it with `shouldSendApnsRegister`. */
export function currentApnsDeviceToken(): string | null {
  return held;
}

/** The APNs branch installs the encrypted-session send here. The default only remembers the token. */
export function setApnsTokenSink(next: (token: string) => void | Promise<void>): void {
  sink = next;
}

export function resetApnsTokenForTests(): void {
  held = null;
  sink = (token) => {
    held = token;
  };
}

/**
 * Ask only after a Use anywhere pairing. A first launch, an unpaired phone, and Use anywhere off
 * do not prompt and do not read a token.
 */
export async function offerApnsDeviceToken(input: ApnsOfferInput): Promise<ApnsOfferResult> {
  if (input.moment === 'launch' || !input.paired || !input.useAnywhere) return 'skipped';
  const already = await input.source.permission();
  const status = already === 'granted' ? 'granted' : await input.source.request();
  if (status !== 'granted') return 'denied';
  const token = (await input.source.token()).trim();
  if (token.length === 0) return 'denied';
  if (input.previousToken !== null && input.previousToken.toLowerCase() === token.toLowerCase()) return 'unchanged';
  held = token;
  await input.send(token);
  return 'sent';
}

/** After `pairFromQr` succeeds with Use anywhere on. Never call this from the first-launch path. */
export async function publishApnsTokenAfterPair(input: {
  paired: boolean;
  useAnywhere: boolean;
  previousToken: string | null;
  source: ApnsTokenSource;
}): Promise<ApnsOfferResult> {
  return offerApnsDeviceToken({
    moment: 'after-pair',
    paired: input.paired,
    useAnywhere: input.useAnywhere,
    previousToken: input.previousToken,
    source: input.source,
    send: (token) => sink(token),
  });
}
