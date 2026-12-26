import { PANES_DRIVE } from '@idx/protocol/config-panes';

/** Read the visible text. The page's own scripts cannot see this world. */
export function readPageScript(): string {
  return `(() => { const t = document.body && document.body.innerText ? document.body.innerText : ''; return JSON.stringify({ ok: true, text: t.slice(0, ${PANES_DRIVE.textMax}) }); })()`;
}

/** Click one element. The selector is data, never code. */
export function clickPageScript(selector: string): string {
  const sel = JSON.stringify(selector);
  const miss = JSON.stringify(PANES_DRIVE.copy.noMatch);
  return `(() => {
    const el = document.querySelector(${sel});
    if (!el) return JSON.stringify({ ok: false, error: ${miss} });
    if (el instanceof HTMLElement) { el.scrollIntoView({ block: 'center', inline: 'nearest' }); el.click(); }
    else el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const label = (el instanceof HTMLElement ? el.innerText : el.textContent) || '';
    return JSON.stringify({ ok: true, text: label.slice(0, 200) });
  })()`;
}

/** Replace the field's text and tell the page it changed. */
export function typePageScript(selector: string, text: string): string {
  const sel = JSON.stringify(selector);
  const value = JSON.stringify(text);
  const miss = JSON.stringify(PANES_DRIVE.copy.noMatch);
  const notField = JSON.stringify(PANES_DRIVE.copy.notField);
  return `(() => {
    const el = document.querySelector(${sel});
    if (!el) return JSON.stringify({ ok: false, error: ${miss} });
    const field = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el : (el instanceof HTMLElement && el.isContentEditable ? el : null);
    if (!field) return JSON.stringify({ ok: false, error: ${notField} });
    field.focus();
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) {
      const proto = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value');
      if (proto && proto.set) proto.set.call(field, ${value}); else field.value = ${value};
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      field.textContent = ${value};
      field.dispatchEvent(new InputEvent('input', { bubbles: true, data: ${value} }));
    }
    return JSON.stringify({ ok: true });
  })()`;
}

/** ticket 1962: the page may only get to the script once it stops loading: after `deadline` (ms since 1970) it does nothing. */
export function actBefore(deadline: number, script: string): string {
  const late = JSON.stringify(JSON.stringify({ ok: false, error: PANES_DRIVE.copy.tooSlow }));
  return `Date.now() > ${deadline} ? ${late} : ${script}`;
}

export function parsePageAnswer(raw: string): { ok: boolean; text?: string; error?: string } {
  try {
    const v = JSON.parse(raw) as { ok?: unknown; text?: unknown; error?: unknown };
    if (!v || typeof v !== 'object') return { ok: false, error: PANES_DRIVE.copy.noAnswer };
    return {
      ok: v.ok === true,
      ...(typeof v.text === 'string' && v.text !== '' ? { text: v.text.slice(0, PANES_DRIVE.textMax) } : {}),
      ...(typeof v.error === 'string' && v.error !== '' ? { error: v.error.slice(0, PANES_DRIVE.errorMax) } : {}),
    };
  } catch {
    return { ok: false, error: PANES_DRIVE.copy.noAnswer };
  }
}
