// React Native 0.88 ships RCTBridge.h inside React.xcframework. A quoted
// #import "RCTBridge.h" either misses that header or, if the search path is
// added by hand, defines the class twice next to the framework module.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const file = require.resolve('@react-native-menu/menu/ios/MenuViewManager.mm');
const from = '#import "RCTBridge.h"';
const to = '#import <React/RCTBridge.h>';
const src = readFileSync(file, 'utf8');
if (src.includes(to)) process.exit(0);
if (!src.includes(from)) {
  console.error(`patch-menu-bridge: expected ${from} in ${file}`);
  process.exit(1);
}
writeFileSync(file, src.replace(from, to));
console.log(`patch-menu-bridge: updated ${file}`);
