/**
 * Stand-in for lane E's `<ShipBar sessionId />` (spec section 10): an empty 40 high strip. Deleted when `ship/ShipBar.tsx` is merged
 * and `ChangesView` imports that instead.
 */
export function ShipBar({ sessionId }: { sessionId: string }) {
  return <div data-testid="ship-bar" data-session={sessionId} className="h-10 shrink-0" />;
}
