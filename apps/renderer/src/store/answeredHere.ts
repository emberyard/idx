/** ticket 1971: the requests answered in this window (not on the phone, by an away rule or by a timeout). This run only. */
const ids = new Set<string>();
export const markAnsweredHere = (permissionId: string): void => { ids.add(permissionId); };
export const unmarkAnsweredHere = (permissionId: string): void => { ids.delete(permissionId); };
export const wasAnsweredHere = (permissionId: string): boolean => ids.has(permissionId);
