/**
 * Pictures build only: how many times the chat screen and its message rows rendered. The frame probe in src/shots.tsx reads and resets these each
 * second, so a scroll run reports re-renders next to frame times. In a normal build the counters stay at zero (the flag is a build-time constant).
 */
export const PERF_ON = process.env.EXPO_PUBLIC_PHONE_SHOTS === '1';
export const perfCount = { screen: 0, rows: 0, prose: 0 };
