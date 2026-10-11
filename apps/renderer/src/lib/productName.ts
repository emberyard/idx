import { PRODUCT_NAME } from '#config';
import { preload } from '../host/preload';

/**
 * The running app's name for titles and copy: PRODUCT_NAME, or its " Dev" variant under a dev build (main says which in the
 * preload bootstrap). Falls back to PRODUCT_NAME when there is no desktop bridge.
 */
export function productName(): string {
  try {
    return preload().productName || PRODUCT_NAME;
  } catch {
    return PRODUCT_NAME;
  }
}
