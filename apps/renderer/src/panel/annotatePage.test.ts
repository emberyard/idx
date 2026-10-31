// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { annotateCallScript, annotatePageScript, type AnnotateTake } from '@idx/protocol/annotate-page';
import { ANNOTATE } from '@idx/protocol/config';

/** ticket 516: the script main runs in the page, exercised in a DOM (jsdom has no layout, so boxes and elementFromPoint are stubbed). */
const run = <T>(code: string): T => JSON.parse((0, eval)(code)) as T;
const take = () => run<AnnotateTake>(annotateCallScript('take'));
const fire = (type: string, x: number, y: number, init: MouseEventInit = {}) => {
  const e = new MouseEvent(type, { clientX: x, clientY: y, bubbles: true, cancelable: true, button: 0, ...init });
  window.dispatchEvent(e);
  return e;
};
function box(el: Element, x: number, y: number, w: number, h: number) {
  el.getBoundingClientRect = () => ({ x, y, left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, toJSON: () => ({}) }) as DOMRect;
}

let target: HTMLElement;
let clicked = 0;
beforeEach(() => {
  document.body.innerHTML = `<main id="app"><section class="card"><button class="buy primary" data-x="1" value="secret" style="color:red">Buy now</button><input type="password" value="hunter2"><script>alert(1)</script></section></main>`;
  target = document.querySelector('button')!;
  clicked = 0;
  target.addEventListener('click', () => { clicked += 1; });
  box(target, 40, 50, 100, 30);
  box(document.body, 0, 0, 800, 600);
  (document as unknown as { elementFromPoint: (x: number, y: number) => Element | null }).elementFromPoint = (x, y) => (x >= 40 && x <= 140 && y >= 50 && y <= 80 ? target : document.body);
  (0, eval)(annotateCallScript('stop'));
});
afterEach(() => { (0, eval)(annotateCallScript('stop')); });

describe('annotate page script', () => {
  it('starts once, is removed by stop, and answers not alive when absent', () => {
    expect(run<{ started: boolean }>(annotatePageScript()).started).toBe(true);
    expect(run<{ started: boolean }>(annotatePageScript()).started).toBe(false);
    expect(document.querySelectorAll('[data-idx-annotate]').length).toBe(1);
    run(annotateCallScript('stop'));
    expect(document.querySelectorAll('[data-idx-annotate]').length).toBe(0);
    expect(take().alive).toBe(false);
  });

  it('a click picks the element under the pointer and the page never receives the click', () => {
    run(annotatePageScript());
    fire('mousemove', 60, 60);
    fire('mousedown', 60, 60);
    fire('mouseup', 60, 60);
    const click = fire('click', 60, 60);
    expect(click.defaultPrevented).toBe(true);
    expect(clicked).toBe(0);
    const { pick } = take();
    expect(pick).not.toBeNull();
    const t = pick!.target;
    expect(t.kind).toBe('element');
    expect(t.tag).toBe('button');
    expect(t.selector).toContain('button.buy.primary');
    expect(t.text).toBe('Buy now');
    expect(t.rect).toMatchObject({ x: 40, y: 50, w: 100, h: 30 });
    expect(pick!.view).toMatchObject({ x: 40, y: 50, w: 100, h: 30 });
    // Only the listed attributes are kept, never the value or an inline style; a script's body is not sent.
    expect(t.html).toContain('class="buy primary"');
    expect(t.html).not.toContain('secret');
    expect(t.html).not.toContain('style=');
    expect(take().pick).toBeNull();
  });

  it('keeps the highlight and ignores the pointer until resumed', () => {
    run(annotatePageScript());
    fire('mousedown', 60, 60); fire('mouseup', 60, 60);
    expect(take().pick).not.toBeNull();
    fire('mousedown', 300, 300); fire('mouseup', 300, 300);
    expect(take().pick).toBeNull();
    run(annotateCallScript('resume'));
    fire('mousedown', 300, 300); fire('mouseup', 300, 300);
    expect(take().pick?.target.tag).toBe('body');
  });

  it('a drag picks an area (and a tiny move is still a click)', () => {
    run(annotatePageScript());
    fire('mousedown', 20, 20); fire('mousemove', 120, 90); fire('mouseup', 120, 90);
    const area = take().pick!;
    expect(area.target.kind).toBe('area');
    expect(area.view).toMatchObject({ x: 20, y: 20, w: 100, h: 70 });
    expect(area.target.html).toBe('');
    run(annotateCallScript('resume'));
    fire('mousedown', 60, 60); fire('mousemove', 61, 61); fire('mouseup', 61, 61);
    expect(take().pick?.target.kind).toBe('element');
  });

  it('Esc is reported once; a long html is cut to the limit', () => {
    target.innerHTML = '<p>' + 'x'.repeat(ANNOTATE.limits.htmlChars * 3) + '</p>';
    run(annotatePageScript());
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(take().esc).toBe(true);
    expect(take().esc).toBe(false);
    fire('mousedown', 60, 60); fire('mouseup', 60, 60);
    expect(take().pick!.target.html.length).toBeLessThanOrEqual(ANNOTATE.limits.htmlChars);
  });

  it('hides the overlay for a screenshot and shows it again', () => {
    run(annotatePageScript());
    const host = document.querySelector<HTMLElement>('[data-idx-annotate]')!;
    run(annotateCallScript('hideOverlay'));
    expect(host.style.visibility).toBe('hidden');
    run(annotateCallScript('show'));
    expect(host.style.visibility).toBe('visible');
  });
});
