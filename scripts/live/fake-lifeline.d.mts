// Types for fake-lifeline.mjs (ticket 1377), so TypeScript tests can import it.
import type { ChildProcess, SpawnOptions } from 'node:child_process';

export const POLL_MS: number;
export const MAX_LIFE_MS: number;
export const KEEPALIVE_MARK: string;
export const KEEPALIVE_CODE: string;
export const LIFELINE_BLOCK: string;
export function keepAliveCode(body?: string, options?: { watchParent?: boolean; maxLifeMs?: number }): string;
export function lifeline(): void;
export function track<T extends ChildProcess>(child: T): T;
export function killTracked(signal?: NodeJS.Signals): void;
export function spawnKeepAlive(body?: string, options?: SpawnOptions): ChildProcess;
