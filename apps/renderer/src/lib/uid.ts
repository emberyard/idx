import { RENDERER } from '#config';

let n = 0;
export const uid = (prefix: string): string => `${prefix}-${Date.now().toString(RENDERER.localIdRadix)}-${(++n).toString(RENDERER.localIdRadix)}`;
