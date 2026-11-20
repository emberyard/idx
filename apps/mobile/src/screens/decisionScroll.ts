/** Where the thread scrolls when a decision card arrives at its end. */
export type DecisionScroll = { kind: 'end' } | { kind: 'offset'; y: number };

export interface DecisionBox {
  /** Whole scrollable content height, view height, and the extra space under the footer. */
  contentH: number;
  viewH: number;
  padBottom: number;
  /** The footer's height, the card's top inside the footer, and the card's height. */
  footerH: number;
  cardY: number;
  cardH: number;
  /** Air kept above the card's top edge. */
  margin: number;
}

/**
 * The end of the thread when the whole card fits the view (it is the last thing, so the end shows all of it). When it does not fit
 * (a small screen, a long command, large text) the card's TOP is brought to the top of the view instead, so its risk, title and
 * question are what you see first and the answers are one scroll away.
 */
export function decisionScroll(b: DecisionBox): DecisionScroll {
  if (b.cardH + b.margin <= b.viewH) return { kind: 'end' };
  const top = b.contentH - b.padBottom - b.footerH + b.cardY;
  return { kind: 'offset', y: Math.max(0, top - b.margin) };
}
