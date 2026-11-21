import * as LocalAuthentication from 'expo-local-authentication';

/**
 * IDX-1113: the confirmation on this phone that "Run without asking" needs (Face ID, Touch ID or the device passcode). The Mac cannot see this step: the phone
 * sends `confirmBypass: true` only after it passed, and the Mac records which phone did it. A phone with no passcode or biometrics set up has no device
 * confirmation to use, so the sheet asks for the word RUN to be typed instead.
 */
export interface DeviceAuth {
  /** `device` = Face ID, Touch ID or a passcode can confirm; `none` = nothing is set up on this phone. */
  level: () => Promise<'device' | 'none'>;
  confirm: (prompt: string) => Promise<boolean>;
}

const real: DeviceAuth = {
  async level() {
    try { return (await LocalAuthentication.getEnrolledLevelAsync()) === LocalAuthentication.SecurityLevel.NONE ? 'none' : 'device'; } catch { return 'none'; }
  },
  async confirm(prompt) {
    try { return (await LocalAuthentication.authenticateAsync({ promptMessage: prompt, cancelLabel: 'Cancel' })).success; } catch { return false; }
  },
};

/** The confirmation in use. The fixture build swaps it for one that says yes, so a flow can run the whole path without a face. */
export const deviceAuth: { current: DeviceAuth } = { current: real };

export const BYPASS_CONFIRM = {
  prompt: 'Confirm to turn on Run without asking',
  typedLabel: 'Type RUN to confirm',
  typedWord: 'RUN',
  notConfirmed: 'Not confirmed. Run without asking stays off.',
} as const;
