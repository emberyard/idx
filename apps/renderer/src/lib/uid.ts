let n = 0;
export const uid = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${(++n).toString(36)}`;
