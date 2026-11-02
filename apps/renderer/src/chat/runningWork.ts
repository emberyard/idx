import type { TaskPart } from './timeline';

/** ticket 755: the one rule for "this task is background work that runs now" (the list, the counts and the transcript all use it). */
export const isRunningWork = (t: Pick<TaskPart, 'status' | 'background'>, working: boolean): boolean => t.status === 'running' && (t.background === true || !working);
