import { createElement, type ComponentType } from 'react';
import { registerRootComponent } from 'expo';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

/* eslint-disable @typescript-eslint/no-require-imports */
// ticket 1904: the pictures build's screen and made-up data are only read, and only bundled, in the pictures build: the bundler drops the branch not taken.
let Screens: ComponentType;
if (process.env.EXPO_PUBLIC_PHONE_SHOTS === '1') Screens = (require('./src/shots') as typeof import('./src/shots')).ShotApp;
else {
  Screens = (require('./src/App') as typeof import('./src/App')).App;
  // Ticket 1899: before the first screen, so a button pressed on an alert finds the app listening. Never in the pictures build.
  (require('./src/push') as typeof import('./src/push')).startPush();
}
/** Row swipes (`kit/SwipeRow`) need this view above every screen. */
const Root = () => createElement(GestureHandlerRootView, { style: { flex: 1 } }, createElement(Screens));

registerRootComponent(Root);
