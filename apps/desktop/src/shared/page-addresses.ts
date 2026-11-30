/**
 * IDX-1359 (review of #1314, finding 4): Chromium refuses a `file://` address from an idx-page:// page before any request exists, so a local
 * page's file:// ADDRESSES are mapped to the router host `idx-page://file/<path>`, which the session gate then routes or refuses. Only
 * addresses: an attribute that carries one, a css url() or @import. Visible text, script text and JSON stay exactly as written.
 * Used twice: on served markup and css (main/browser/page-scheme), and on attributes a script sets at run time (preload/page-addresses,
 * in the pane's isolated world). The mapping grants nothing: a page could write the router address itself, and every gate rule applies.
 * No imports, so the sandboxed preload bundles it as is.
 */
export const PAGE_ROUTER = 'idx-page://file';
/** IDX-1360: the pane preload tells the view of a real (isTrusted) click on a link, with the link's address. */
export const PAGE_CLICK_CHANNEL = 'idx-page:link-click';
/** IDX-1360: the pane preload asks (sync, at document start) whether a page of another folder caused this load. */
export const PAGE_STRIP_CHANNEL = 'idx-page:cross-folder-load';
/** Attributes that carry addresses (style: only its url() values). xlink:href is SVG's older href. */
export const ADDRESS_ATTRIBUTES: readonly string[] = ['src', 'href', 'srcset', 'imagesrcset', 'poster', 'data', 'action', 'xlink:href', 'style'];

const FILE_PREFIX = /^(\s*)file:\/\/(?:localhost)?(?=\/)/i;
const SRCSET_ITEM = /(^|,)(\s*)file:\/\/(?:localhost)?(?=\/)/gi;
// url( "file:///x" ) and @import "file:///x" (css strings and unquoted url()).
const CSS_URL = /(url\(\s*['"]?)\s*file:\/\/(?:localhost)?(?=\/)/gi;
const CSS_IMPORT = /(@import\s+['"])\s*file:\/\/(?:localhost)?(?=\/)/gi;

/** One address: `file:///x` or `file://localhost/x` at its start becomes `idx-page://file/x`; anything else is unchanged. */
export const mapAddress = (v: string): string => v.replace(FILE_PREFIX, `$1${PAGE_ROUTER}`);
/** A srcset: each candidate's address. */
export const mapSrcset = (v: string): string => v.replace(SRCSET_ITEM, `$1$2${PAGE_ROUTER}`);
/** Css text (a stylesheet, a <style> element, a style attribute): only url() and @import addresses. */
export const mapCss = (v: string): string => v.replace(CSS_URL, `$1${PAGE_ROUTER}`).replace(CSS_IMPORT, `$1${PAGE_ROUTER}`);

/** The mapped value of one attribute (lower-case name), or the value unchanged. */
export function mapAttribute(name: string, value: string): string {
  if (!/file:/i.test(value)) return value;
  if (name === 'style') return mapCss(value);
  if (name === 'srcset' || name === 'imagesrcset') return mapSrcset(value);
  return ADDRESS_ATTRIBUTES.includes(name) ? mapAddress(value) : value;
}

// Elements whose content is raw text (never markup): script text, css, and text the person reads.
const RAW_TEXT = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'noembed', 'noframes', 'plaintext', 'iframe', 'noscript']);
const ATTR_RE = /([^\s"'<>/=]+)(\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** One tag's attribute text with its address attributes mapped (quotes and spacing kept). */
function mapTagAttributes(attrs: string): string {
  return attrs.replace(ATTR_RE, (whole: string, name: string, eq: string | undefined, dq: string | undefined, sq: string | undefined, bare: string | undefined) => {
    if (eq === undefined) return whole;
    const value = dq ?? sq ?? bare ?? '';
    const mapped = mapAttribute(name.toLowerCase(), value);
    if (mapped === value) return whole;
    return `${name}${eq.slice(0, eq.indexOf('=') + 1)}${eq.slice(eq.indexOf('=') + 1).replace(value, () => mapped)}`;
  });
}

/**
 * Markup (html, xhtml, svg): addresses in attributes of tags and in <style> elements' url()s are mapped. Text between tags, comments,
 * CDATA and the content of script, textarea, title and the like are copied as they are.
 */
export function mapMarkup(text: string): string {
  if (!/file:/i.test(text)) return text;
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const lt = text.indexOf('<', i);
    if (lt === -1) { out += text.slice(i); break; }
    out += text.slice(i, lt);
    if (text.startsWith('<!--', lt)) {
      const end = text.indexOf('-->', lt + 4);
      const stop = end === -1 ? n : end + 3;
      out += text.slice(lt, stop); i = stop; continue;
    }
    if (text.startsWith('<![CDATA[', lt)) {
      const end = text.indexOf(']]>', lt + 9);
      const stop = end === -1 ? n : end + 3;
      out += text.slice(lt, stop); i = stop; continue;
    }
    const m = /^<([A-Za-z][^\s/>]*)/.exec(text.slice(lt, lt + 64));
    if (!m) { out += '<'; i = lt + 1; continue; }
    const close = findTagEnd(text, lt + m[0].length);
    const tagName = m[1]!.toLowerCase();
    const attrs = text.slice(lt + m[0].length, close);
    out += `${m[0]}${mapTagAttributes(attrs)}>`;
    i = close + 1;
    if (i > n) break;
    const local = tagName.includes(':') ? tagName.slice(tagName.indexOf(':') + 1) : tagName;
    if (RAW_TEXT.has(local) && !/\/\s*$/.test(attrs)) {
      const endRe = new RegExp(`</${tagName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*>`, 'i');
      const rest = text.slice(i);
      const em = endRe.exec(rest);
      const body = em ? rest.slice(0, em.index) : rest;
      out += local === 'style' ? mapCss(body) : body;
      i += body.length;
    }
  }
  return out;
}

/** The `>` that closes a tag opened before `from` (a `>` inside a quoted attribute value does not). */
function findTagEnd(text: string, from: number): number {
  let q: string | null = null;
  for (let j = from; j < text.length; j++) {
    const c = text[j];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") {
      // a quote opens a value only right after `=` (spaces allowed)
      let k = j - 1;
      while (k >= from && /\s/.test(text[k]!)) k--;
      if (text[k] === '=') q = c;
      continue;
    }
    if (c === '>') return j;
  }
  return text.length;
}
