import type { ComponentType } from 'react';
import { registerRootComponent } from 'expo';

/* eslint-disable @typescript-eslint/no-require-imports */
// ticket 1904: the pictures build's screen and made-up data are only read, and only bundled, in the pictures build: the bundler drops the branch not taken.
let Root: ComponentType;
if (process.env.EXPO_PUBLIC_PHONE_SHOTS === '1') Root = (require('./src/shots') as typeof import('./src/shots')).ShotApp;
else Root = (require('./src/App') as typeof import('./src/App')).App;

registerRootComponent(Root);
