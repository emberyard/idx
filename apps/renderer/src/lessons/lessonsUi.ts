import { create } from 'zustand';

/** ticket 522: what the Lessons dialogs show. `list` = the ⌘K "Lessons" dialog; `save` = Save as lesson, prefilled from an answer. */
export interface LessonDraft { sessionId: string; projectId: string | null; cli: string | null; fix: string; promptId: string | null }
interface LessonsUi { list: boolean; save: LessonDraft | null }
export const useLessonsUi = create<LessonsUi>(() => ({ list: false, save: null }));
export const openLessons = (): void => useLessonsUi.setState({ list: true });
export const openSaveLesson = (draft: LessonDraft): void => useLessonsUi.setState({ save: draft });
