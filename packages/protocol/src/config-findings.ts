/** IDX-1888: Claude's `ReportFindings` tool (the result of `/code-review`), drawn as a list. */
export const FINDINGS = {
  tool: 'ReportFindings',
  severities: ['important', 'pre_existing', 'nit'],
  copy: {
    none: 'Code review: no findings.',
    head: (n: number): string => `${n} ${n === 1 ? 'finding' : 'findings'}`,
    severity: { important: (n: number): string => `${n} important`, pre_existing: (n: number): string => `${n} pre-existing`, nit: (n: number): string => `${n} ${n === 1 ? 'nit' : 'nits'}` },
    label: { important: 'Important', pre_existing: 'Pre-existing', nit: 'Nit' },
    outcome: { fixed: 'Fixed', skipped: 'Skipped', no_change_needed: 'No change needed' },
    choose: (title: string): string => `Include in the fix request: ${title}`,
    ask: 'Ask it to fix these',
    /** Put into the message box for the person to read and send. */
    request: (rows: readonly string[]): string => `Fix these review findings:\n${rows.map((r) => `- ${r}`).join('\n')}\n`,
  },
} as const;
