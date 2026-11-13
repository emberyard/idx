import './src/link/install-random';
import { registerRootComponent } from 'expo';
import { App } from './src/App';
import { ShotApp } from './src/shots';

registerRootComponent(process.env.EXPO_PUBLIC_PHONE_SHOTS === '1' ? ShotApp : App);
