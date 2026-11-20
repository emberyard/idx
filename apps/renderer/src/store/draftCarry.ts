import type { Profile } from '../host/rpc';
import type { Draft } from './store';

/**
 * What the new-chat pickers show: the CLI (account), model, mode and chat options. The first send creates the chat with exactly
 * these, so a draft that moves to another place (the In chip, or the first send going to the project the In chip names) keeps
 * them instead of loading that place's defaults behind the person's back.
 */
export type DraftChips = Pick<Draft, 'profileId' | 'model' | 'mode' | 'chatOptions' | 'modelAgent'>;

export function chipsOf(d: Draft): DraftChips {
  return { profileId: d.profileId, model: d.model, mode: d.mode, chatOptions: d.chatOptions, modelAgent: d.modelAgent };
}

/**
 * The chips a moved draft lands with. `fresh` is the target place's own defaults (used only where the picked value cannot apply
 * there): an account that is gone falls back to the place's account, and Bypass is kept only where Bypass was already confirmed
 * (it asks once per project; moving a draft never skips that question).
 */
export function carryChips(picked: DraftChips, fresh: DraftChips, profiles: readonly Pick<Profile, 'id'>[], bypassOk: boolean): DraftChips {
  if (!picked.profileId || !profiles.some((p) => p.id === picked.profileId)) return fresh;
  return { ...picked, mode: picked.mode === 'bypass' && !bypassOk ? fresh.mode : picked.mode };
}
