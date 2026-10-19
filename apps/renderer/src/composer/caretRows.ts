/**
 * Ticket 350: whether the caret of a textarea is on its first / last VISUAL row (a wrapped line has several). The CLI walks its
 * history with Up once the caret is on the first row (Down on the last), so a recalled one-line prompt needs one press, not two.
 * Measured on a hidden mirror of the box (same font, width and padding), only when an arrow key asks.
 */
const COPY = ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'boxSizing', 'tabSize', 'textTransform', 'textIndent', 'wordBreak', 'overflowWrap'] as const;

export function caretRows(el: HTMLTextAreaElement): { first: boolean; last: boolean } {
  const pos = el.selectionStart;
  const value = el.value;
  if (el.selectionStart !== el.selectionEnd) return { first: false, last: false };
  const cs = getComputedStyle(el);
  const mirror = document.createElement('div');
  for (const k of COPY) mirror.style[k] = cs[k];
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.left = '-9999px';
  mirror.style.top = '0';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.width = `${el.getBoundingClientRect().width}px`;
  const marker = document.createElement('span');
  marker.textContent = '​';
  mirror.append(document.createTextNode(value.slice(0, pos)), marker, document.createTextNode(value.slice(pos)));
  document.body.append(mirror);
  try {
    // The span sits a few px inside its line box, so rows are counted in line heights, not compared in px.
    const line = Number.parseFloat(cs.lineHeight) || marker.offsetHeight || 1;
    const padTop = Number.parseFloat(cs.paddingTop) || 0;
    const padBottom = Number.parseFloat(cs.paddingBottom) || 0;
    const row = Math.floor((marker.offsetTop - padTop + marker.offsetHeight / 2) / line); // the span's middle decides its row
    const rows = Math.max(1, Math.round((mirror.scrollHeight - padTop - padBottom) / line));
    return { first: row <= 0, last: row >= rows - 1 };
  } finally {
    mirror.remove();
  }
}
