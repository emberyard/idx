import { createRequire } from 'node:module';

/** The host package version (apps/host/package.json). Resolves the same from src/ and dist/. */
export const HOST_VERSION: string = (createRequire(import.meta.url)('../package.json') as { version: string }).version;
