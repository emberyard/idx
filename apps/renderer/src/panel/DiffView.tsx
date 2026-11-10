/**
 * ticket 1166 (wave 5): the Diff panel became the Changes view (`review/ChangesView.tsx`). `DiffView` stays exported for the pop-out window
 * (`poppedElsewhere` kind `'diff'`) and for older imports; it is removed one release after this.
 */
export { ChangesView as DiffView } from '../review/ChangesView';
