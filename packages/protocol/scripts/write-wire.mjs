#!/usr/bin/env node
// IDX-1838: writes dist/wire.json, the whole wire shape of this build (see src/wire-fit.ts). Runs after tsc in this package's build.
import { writeFileSync } from 'node:fs';
import { PROTOCOL_VERSION } from '../dist/config.js';
import { events, methods } from '../dist/schemas/index.js';
import { WIRE_FILE, wireShapeOf } from '../dist/wire-fit.js';

writeFileSync(new URL(`../dist/${WIRE_FILE}`, import.meta.url), JSON.stringify(wireShapeOf({ protocol: PROTOCOL_VERSION, methods, events })));
