/**
 * One approval covers every worker a lead starts in the same reply.
 * The first start-worker card is the one the person sees. Later ones in that turn fold into it.
 * Allowing it allows the rest until the turn ends. A new reply asks again.
 */

export type BatchSee = 'allow' | 'card' | 'fold';

export class WorkerBatch {
  private readonly grant = new Set<string>();
  /** The open card for this chat, if the person has not answered it yet. */
  private readonly pending = new Map<string, string>();
  /** Permission ids folded into that card. */
  private readonly folded = new Map<string, string[]>();

  see(sessionId: string, permissionId: string): BatchSee {
    if (this.grant.has(sessionId)) return 'allow';
    const primary = this.pending.get(sessionId);
    if (primary === undefined) {
      this.pending.set(sessionId, permissionId);
      return 'card';
    }
    if (primary === permissionId) return 'card';
    const list = this.folded.get(primary) ?? [];
    if (!list.includes(permissionId)) this.folded.set(primary, [...list, permissionId]);
    return 'fold';
  }

  grantTurn(sessionId: string): void {
    this.grant.add(sessionId);
  }

  /** A deny or a cancel: the next start in this turn asks again. */
  revoke(sessionId: string): void {
    this.grant.delete(sessionId);
    this.pending.delete(sessionId);
  }

  /**
   * The ids folded into this card, once. Only the card the person answered returns them.
   * Clears the pending entry first so answering those ids cannot fold again.
   */
  takeFolded(sessionId: string, permissionId: string): string[] {
    if (this.pending.get(sessionId) !== permissionId) return [];
    this.pending.delete(sessionId);
    const extras = this.folded.get(permissionId) ?? [];
    this.folded.delete(permissionId);
    return extras;
  }

  /** The reply is over. The next reply asks again. An open card is left as it is. */
  endTurn(sessionId: string): void {
    this.grant.delete(sessionId);
  }
}
