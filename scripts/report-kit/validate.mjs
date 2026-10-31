// IDX-508: a small HTML validity check for the report kit (no dependency). It checks what the builder can get wrong:
// document skeleton, balanced and correctly nested tags, unique ids, in-page links that point somewhere, and no external loads.
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = ['script', 'style'];

/** Returns a list of problems (empty = valid). */
export function validateHtml(html) {
  const problems = [];
  if (!/^<!doctype html>/i.test(html)) problems.push('missing <!doctype html>');
  if (!/<html[^>]*\slang="[a-z-]+"/i.test(html)) problems.push('<html> has no lang');
  if (!/<title>[^<]+<\/title>/i.test(html)) problems.push('missing or empty <title>');
  if (!/<meta[^>]*name="viewport"/i.test(html)) problems.push('missing viewport meta');
  if (!/<meta[^>]*charset=/i.test(html)) problems.push('missing charset meta');

  // Raw-text elements: keep the tags, drop the content, so "<" in a script cannot read as a tag.
  let body = html;
  for (const tag of RAW) {
    const re = new RegExp(`(<${tag}\\b[^>]*>)([\\s\\S]*?)(</${tag}>)`, 'gi');
    body = body.replace(re, (_m, open, inner, close) => {
      if (new RegExp(`</${tag}`, 'i').test(inner)) problems.push(`stray </${tag} inside <${tag}>`);
      return open + close;
    });
  }

  const stack = [];
  const ids = new Map();
  const hrefs = [];
  const tagRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=`]+))?)*)\s*(\/?)>/g;
  let last = 0;
  let m;
  while ((m = tagRe.exec(body))) {
    const between = body.slice(last, m.index);
    if (/<[^!]/.test(between.replace(/<!--[\s\S]*?-->/g, ''))) problems.push(`malformed markup near "${between.slice(0, 40)}"`);
    last = tagRe.lastIndex;
    const [, closing, rawName, attrs, selfClose] = m;
    const name = rawName.toLowerCase();
    if (closing) {
      if (VOID.has(name)) { problems.push(`</${name}> closes a void element`); continue; }
      const top = stack.pop();
      if (top !== name) problems.push(`</${name}> closes <${top ?? 'nothing'}>`);
      continue;
    }
    for (const a of attrs.matchAll(/\s([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>=`]+)))?/g)) {
      const key = a[1].toLowerCase();
      const val = a[2] ?? a[3] ?? a[4] ?? '';
      if (key === 'id') {
        if (ids.has(val)) problems.push(`duplicate id "${val}"`);
        ids.set(val, true);
      }
      if (key === 'href' || key === 'src') hrefs.push([name, key, val]);
    }
    if (!VOID.has(name) && !selfClose) stack.push(name);
  }
  if (stack.length) problems.push(`unclosed: ${stack.join(' > ')}`);
  for (const [name, key, val] of hrefs) {
    if (key === 'href' && val.startsWith('#')) {
      if (val.length < 2 || !ids.has(val.slice(1))) problems.push(`${name} href="${val}" points nowhere`);
    } else problems.push(`${name} ${key}="${val}" is not an in-page link`);
  }
  return problems;
}

/** Every place the document could reach outside itself: URLs, protocol-relative links, @import, external tags. */
export function externalReferences(html) {
  const out = [];
  for (const re of [/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)]*/gi, /(?:src|href|action|poster)\s*=\s*["']?\/\//gi, /@import\b/gi, /url\(\s*["']?(?!data:|#)/gi, /<(?:link|iframe|object|embed|img|audio|video|source|form)\b/gi, /<script\b[^>]*\ssrc=/gi]) {
    for (const m of html.matchAll(re)) out.push(m[0]);
  }
  return out;
}
