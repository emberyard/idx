/**
 * The renderer's single config entry point. Everything comes from @idx/protocol;
 * RENDERER lives in `subsystem-d` until it is folded into `@idx/protocol/config` at merge
 * (then only this file changes).
 */
export { PRODUCT_NAME, APP_ID } from '@idx/protocol/config';
export { RENDERER } from '@idx/protocol/subsystem-d';
