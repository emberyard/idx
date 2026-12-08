/**
 * IDX-509: layered defaults (local slice). Instruction-like text IDX ships (working rules, the hand-off template, the pack header)
 * can be overridden by the person, for every project or for one, and put back to the built-in text. Highest layer wins:
 * project > user > remote > built-in. The `remote` layer is a reserved slot for signed bundles later: nothing fills it today.
 * Only text that is an instruction to a model or a template the person sends belongs here; UI copy never does.
 * Its own file so other work on config does not collide. Browser-safe: no node built-ins.
 */
import { RECAP, WORKING_RULES } from './config.js';

export type LayeredKind = 'rules' | 'templates' | 'instructions';

export interface LayeredItem {
  /** Stable, never reused: `<kind-prefix>:<name>`. */
  id: string;
  kind: LayeredKind;
  title: string;
  summary: string;
  /** The built-in text (the same constant the feature reads when no layer says anything). */
  text: string;
}

const RULE_PREFIX = 'rule:';

export const LAYERED_DEFAULTS = {
  /** Labs switch id (`LABS.features`). Off = no override of the new kinds is applied and the Settings card is hidden. */
  labId: 'defaults.layered',
  /** Highest first. `remote` has no source yet. */
  layers: ['project', 'user', 'remote', 'built-in'] as const,
  /** One edited text is cut at this many characters. */
  textMaxChars: 4000,
  /** Rule items keep their text overrides in the Working rules settings keys so the two pages always agree. */
  rulePrefix: RULE_PREFIX,
  kinds: [
    { id: 'rules', title: 'Working rules', help: 'The standing instructions sent to every chat. On or off stays on the Working rules page.' },
    { id: 'templates', title: 'Templates', help: 'Text IDX puts in the message box for you to send, such as the hand-off to a fresh chat.' },
    { id: 'instructions', title: 'Instructions', help: 'Wording that tells an agent how to read what follows.' },
  ] as const satisfies readonly { id: LayeredKind; title: string; help: string }[],
  items: [
    ...WORKING_RULES.rules.map((r): LayeredItem => ({ id: `${RULE_PREFIX}${r.id}`, kind: 'rules', title: r.title, summary: r.summary, text: r.text })),
    { id: 'template:handoff.heading', kind: 'templates', title: 'Hand-off: opening line', summary: 'The first line of the message that continues a chat in a fresh one.', text: RECAP.copy.handoff.heading },
    { id: 'template:handoff.noTranscript', kind: 'templates', title: 'Hand-off: no transcript line', summary: 'Said when the earlier chat has no transcript the new agent could read.', text: RECAP.copy.handoff.noTranscript },
    { id: 'template:handoff.next', kind: 'templates', title: 'Hand-off: closing line', summary: 'The last line, where you type what to do next.', text: RECAP.copy.handoff.next },
    { id: 'instruction:pack.header', kind: 'instructions', title: 'Working rules: header', summary: 'The line above the rules that tells the agent where they come from.', text: WORKING_RULES.packHeader },
  ] as readonly LayeredItem[],
  copy: {
    section: 'Defaults and overrides',
    intro: 'Each item below comes from the built-in default, or from your own text, or from one project. A project wins over your every-project text, which wins over the built-in default. Nothing is written into your project folders.',
    layerLabel: { project: 'This project', user: 'Yours', remote: 'Remote', 'built-in': 'Built-in' },
    scopeUser: 'Every project',
    scopeLabel: 'Edit for',
    edit: 'Edit',
    save: 'Save',
    cancel: 'Cancel',
    reset: 'Reset to default',
    diff: 'Show changes',
    hideDiff: 'Hide changes',
    sameAsDefault: 'Same as the built-in default.',
    diffAdded: 'Added',
    diffRemoved: 'Removed',
    projectNote: 'Your every-project text is the starting point; a project text replaces it for this project only.',
    labOffNote: 'Overrides of templates and instructions apply only while Settings ▸ Chats ▸ Beta features ▸ Layered defaults is on.',
    notSaved: "Setting wasn't saved",
    loadFailed: "Defaults didn't load",
    loading: 'Loading defaults',
  },
} as const;

export type LayeredItemId = string;
