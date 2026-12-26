jest.mock('expo-symbols', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    SymbolView: (props) => React.createElement(View, { accessibilityLabel: props.name, style: props.style }),
  };
});

jest.mock('@react-native-menu/menu', () => {
  const React = require('react');
  const { View } = require('react-native');
  // The entries are read from `actions`; a test picks one with fireEvent(menu, 'pressAction', { nativeEvent: { event: id } }).
  return { MenuView: ({ children, ...props }) => React.createElement(View, props, children) };
});

// IDX-1247: no microphone in tests. A fake speech module; a test drives its events through `global.__speech`.
jest.mock('expo-speech-recognition', () => {
  const listeners = {};
  const api = {
    granted: true, onDevice: true, started: null, stopped: 0, aborted: 0,
    requestPermissionsAsync: jest.fn(async () => ({ granted: api.granted })),
    supportsOnDeviceRecognition: jest.fn(() => api.onDevice),
    start: jest.fn((o) => { api.started = o; }),
    stop: jest.fn(() => { api.stopped += 1; }),
    abort: jest.fn(() => { api.aborted += 1; }),
    addListener: (ev, fn) => { (listeners[ev] = listeners[ev] || new Set()).add(fn); return { remove: () => listeners[ev].delete(fn) }; },
    emit: (ev, payload) => { for (const fn of [...(listeners[ev] || [])]) fn(payload); },
    reset: () => { for (const k of Object.keys(listeners)) delete listeners[k]; api.granted = true; api.onDevice = true; api.started = null; api.stopped = 0; api.aborted = 0; },
  };
  global.__speech = api;
  return { ExpoSpeechRecognitionModule: api };
});

// Ticket 1819: a fake clipboard. A test reads `global.__clipboard.text`, or sets `.fail` to make a copy fail.
jest.mock('expo-clipboard', () => {
  const api = { text: null, fail: false, setStringAsync: jest.fn(async (t) => { if (api.fail) return false; api.text = t; return true; }) };
  global.__clipboard = api;
  return api;
});
