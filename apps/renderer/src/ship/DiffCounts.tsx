/** ticket 1183 (R2-35): "+6 −2" with a side that is zero left out ("+6"), so nothing reads as a loss it is not. Signed with U+2212. `scope` says what the numbers count, when a nearby count is a different fact. */
export function DiffCounts({ add, del, scope, className }: { add: number; del: number; scope?: string; className?: string }) {
  return (
    <span data-testid="diff-counts" className={`inline-flex shrink-0 items-baseline gap-1.5 tabular-nums ${className ?? ''}`}>
      {scope ? <span data-count-scope className="font-sans text-muted-foreground">{scope} </span> : null}
      {add > 0 ? <span className="text-success-foreground">+{add}</span> : null}
      {del > 0 ? <span className="text-diff-del">−{del}</span> : null}
    </span>
  );
}
