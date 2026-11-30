import { describe, expect, it, jest } from '@jest/globals';

// This package has no Node typings (React Native types only): the one Node call is typed by hand.
declare const __dirname: string;
const { execFileSync } = jest.requireActual('node:child_process') as { execFileSync: (cmd: string, args: string[], opts: { cwd: string; env: Record<string, string | undefined>; encoding: 'utf8'; timeout: number }) => string };
jest.setTimeout(120_000);

/**
 * IDX-1113: Apple refuses a TestFlight upload (error 90683) when the generated Info.plist lacks a purpose string for a
 * sensitive API. The expo-camera plugin with `microphonePermission: false` used to strip the microphone string the
 * speech plugin adds, so both variants must keep every key. Resolves the real Expo config, after all plugins ran.
 */
const KEYS = [
  'NSMicrophoneUsageDescription',
  'NSPhotoLibraryUsageDescription',
  'NSSpeechRecognitionUsageDescription',
  'NSCameraUsageDescription',
  'NSLocalNetworkUsageDescription',
  'NSFaceIDUsageDescription',
];

function infoPlist(variant: 'stable' | 'nightly'): Record<string, unknown> {
  const env = { ...process.env, IDX_PHONE_VARIANT: variant === 'nightly' ? 'nightly' : '' };
  const out = execFileSync('npx', ['expo', 'config', '--type', 'introspect', '--json'], { cwd: `${__dirname}/..`, env, encoding: 'utf8', timeout: 90_000 });
  return JSON.parse(out).ios.infoPlist;
}

describe('iOS purpose strings in the resolved Expo config', () => {
  for (const variant of ['stable', 'nightly'] as const) {
    it(`${variant} keeps every purpose string`, () => {
      const plist = infoPlist(variant);
      for (const k of KEYS) expect(typeof plist[k] === 'string' && (plist[k] as string).length > 10).toBe(true);
      // IDX-1113: pictures. The camera string names both uses (the pairing code, a photo for a message); the photo library string names the picture.
      expect(String(plist.NSCameraUsageDescription)).toMatch(/photo/i);
      expect(String(plist.NSCameraUsageDescription)).toMatch(/pairing code/i);
      expect(String(plist.NSPhotoLibraryUsageDescription)).toMatch(/picture/i);
      // Run without asking is confirmed with Face ID on the phone: the string says so.
      expect(String(plist.NSFaceIDUsageDescription)).toMatch(/Run without asking/);
      // IDX-1356: each app may browse only its own channel's Bonjour type, so Nightly and stable never see each other's Mac app.
      expect(plist.NSBonjourServices).toEqual([variant === 'nightly' ? '_idx-nightly._tcp' : '_idx-phone._tcp']);
    });
  }
});
