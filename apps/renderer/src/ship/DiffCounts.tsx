/** ticket 1183 (R2-35): "+6 −2" with a side that is zero left out ("+6"), so nothing reads as a loss it is not. Signed with U+2212. */
export function DiffCounts({ add, del, className }: { add: number; del: number; className?: string }) {
  return (
    <span data-testid="diff-counts" className={`inline-flex shrink-0 items-baseline gap-1.5 tabular-nums ${className ?? ''}`}>
      {add > 0 || del === 0 ? <span className="text-success-foreground">+{add}</span> : null}
      {del > 0 ? <span className="text-diff-del">−{del}</span> : null}
    </span>
  );
}
