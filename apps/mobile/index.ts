import { createElement } from 'react';
import { registerRootComponent } from 'expo';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { App } from './src/App';
import { startPush } from './src/push';
import { ShotApp } from './src/shots';

const shots = process.env.EXPO_PUBLIC_PHONE_SHOTS === '1';
// Ticket 1899: before the first screen, so a button pressed on an alert finds the app listening. Never in the picture build.
if (!shots) startPush();
/** Row swipes (`kit/SwipeRow`) need this view above every screen. */
function Root() {
  return createElement(GestureHandlerRootView, { style: { flex: 1 } }, createElement(shots ? ShotApp : App));
}
registerRootComponent(Root);
