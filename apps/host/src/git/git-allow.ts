import { assertShipGh, assertShipGit, checkShipGh, checkShipGit, type ShipCheck, type ShipGitContext } from '@idx/protocol/ship-allow';

/**
 * IDX-1166 lane C: the ONE place the host asks "may IDX run this git or gh command?" (spec section 7). It is the protocol's closed list
 * (`ship-allow.ts`) under the names the spec gives. Nothing else in the host starts git or gh for review and ship: `ShipRunner` calls
 * these before it spawns, so a command that is not on the list throws and no process starts.
 */

/** Throws `ShipNotAllowed` unless `git <args>` is one of the listed shapes. `ctx` is what only the host knows (default branch, unpushed, undo path). */
export function assertShipGitAllowed(args: readonly string[], ctx?: ShipGitContext): void { assertShipGit(args, ctx); }
/** Throws `ShipNotAllowed` unless `gh <args>` is one of the listed shapes. Never a sign-in or a settings change. */
export function assertShipGhAllowed(args: readonly string[]): void { assertShipGh(args); }
export function checkShipGitAllowed(args: readonly string[], ctx?: ShipGitContext): ShipCheck { return checkShipGit(args, ctx); }
export function checkShipGhAllowed(args: readonly string[]): ShipCheck { return checkShipGh(args); }
export { ShipNotAllowed, isProtectedBranch, type ShipGitContext } from '@idx/protocol/ship-allow';
