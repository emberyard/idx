/**
 * IDX-1185 PH-69: one test id per approval control, for both phone apps and Maestro.
 * Native hold today uses `allow-serious-hold`. The next lane switches that call site to `hold`.
 */
export const APPROVAL_TEST_IDS = {
  allow: 'allow',
  deny: 'deny',
  review: 'review',
  undo: 'allow-undo',
  undoButton: 'allow-undo-btn',
  runNow: 'allow-run-now',
  hold: 'allow-confirm-send',
  confirm: 'allow-confirm',
  confirmDeny: 'allow-confirm-deny',
  denyNote: 'deny-note',
  questionSend: 'question-send',
  questionSkip: 'question-skip',
  questionOther: 'question-other',
  allowAll: 'allow-all-low',
  always: 'always',
} as const;

export type ApprovalTestId = (typeof APPROVAL_TEST_IDS)[keyof typeof APPROVAL_TEST_IDS];
