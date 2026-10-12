import { create } from 'zustand';
import type { ClaudeDefaults, HostClient } from '../host/rpc';

/**
 * ticket 63: what a new chat inherits from the user's Claude Code settings (~/.claude/settings.json), like `claude` in a
 * terminal: the permission mode picker's starting value and the "follow Claude Code" phone access default.
 * Fetched once per window and again when the window regains focus (the file may have been edited meanwhile).
 */
export const useClaudeDefaults = create<{ defaults: ClaudeDefaults | null }>(() => ({ defaults: null }));

const valid = (d: unknown): d is ClaudeDefaults =>
  typeof d === 'object' && d !== null && 'permissionMode' in d && typeof (d as ClaudeDefaults).remoteControlAtStartup === 'boolean';

/** Resolves to the fresh value (null when the host could not say); the cache keeps the last good one. */
export async function loadClaudeDefaults(client: HostClient): Promise<ClaudeDefaults | null> {
  try {
    const d = await client.call('claude.defaults', {});
    if (!valid(d)) return null;
    useClaudeDefaults.setState({ defaults: d });
    return d;
  } catch {
    return null;
  }
}

/** The permission mode Claude Code's settings ask new chats to start in (null = not set there). */
export const claudeDefaultMode = () => useClaudeDefaults.getState().defaults?.permissionMode ?? null;
