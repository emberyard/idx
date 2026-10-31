import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type Mod = {
  buildChecked: (spec: unknown) => string;
  buildReport: (spec: unknown) => string;
  validateSpec: (spec: unknown) => unknown;
  REPORT_KIT: { defaultTheme: string; themes: string[][] };
};
type Val = { validateHtml: (html: string) => string[]; externalReferences: (html: string) => string[] };
const kit = (await import(new URL('../../../scripts/report-kit/build.mjs', import.meta.url).href)) as Mod;
const val = (await import(new URL('../../../scripts/report-kit/validate.mjs', import.meta.url).href)) as Val;

const dir = new URL('../../../scripts/report-kit/examples/', import.meta.url);
const examples = readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => ({ f, spec: JSON.parse(readFileSync(new URL(f, dir), 'utf8')) }));

describe('IDX-508: report kit', () => {
  it('ships at least two example specs', () => {
    expect(examples.length).toBeGreaterThanOrEqual(2);
  });

  for (const { f, spec } of examples) {
    describe(f, () => {
      const html = kit.buildChecked(spec);
      it('is valid HTML', () => expect(val.validateHtml(html)).toEqual([]));
      it('has no external URL or load of any kind', () => {
        expect(val.externalReferences(html)).toEqual([]);
        expect(html).not.toMatch(/https?:|\/\/[a-z]/i);
      });
      it('opens with TL;DR and KPI tiles before the first section', () => {
        const tldr = html.indexOf('class="tldr"');
        const tiles = html.indexOf('class="tiles"');
        const first = html.indexOf('<section id="', html.indexOf('id="summary"') + 10);
        expect(tldr).toBeGreaterThan(0);
        expect(tiles).toBeGreaterThan(tldr);
        expect(first).toBeGreaterThan(tiles);
      });
      it('has a sticky nav with a link per section and a Balanced-first theme switcher', () => {
        const sections = (html.match(/<section id=/g) ?? []).length;
        expect((html.match(/<li><a href="#/g) ?? []).length).toBe(sections);
        expect(html).toContain('position:sticky');
        expect(html).toContain('data-theme="balanced"');
        expect(html).toMatch(/<input type="radio" name="theme" value="balanced" checked>/);
        for (const [v] of kit.REPORT_KIT.themes) expect(html).toContain(`value="${v}"`);
        for (const v of ['light', 'balanced', 'dark']) expect(html).toContain(`:root[data-theme="${v}"]`);
      });
      it('draws charts as inline SVG and tags every table and chart with source and confidence', () => {
        const tagged = (html.match(/class="tags"/g) ?? []).length;
        const things = (html.match(/<table class="sortable"/g) ?? []).length + (html.match(/<figure>/g) ?? []).length;
        expect(tagged).toBe(things);
        expect(html).toContain('<svg viewBox=');
        expect(html).toMatch(/class="tag conf-(high|medium|low)"/);
      });
      it('sorts tables with real buttons, fits a phone and respects reduced motion', () => {
        expect(html).toMatch(/<th scope="col" data-type="(text|number)"[^>]*><button type="button" class="sort"/);
        expect(html).toContain('name="viewport" content="width=device-width, initial-scale=1"');
        expect(html).toContain('@media (max-width:640px)');
        expect(html).toContain('@media (prefers-reduced-motion:no-preference)');
        expect(html).not.toMatch(/animation\s*:/);
      });
      it('is the same bytes for the same spec', () => expect(kit.buildChecked(spec)).toBe(html));
    });
  }

  it('escapes spec text', () => {
    const base = examples[0]!.spec as { title: string };
    const html = kit.buildChecked({ ...base, title: '<script>x</script> & "q"' });
    expect(html).toContain('<title>&lt;script&gt;x&lt;/script&gt; &amp; &quot;q&quot;</title>');
    expect(html).not.toContain('<script>x</script>');
  });

  it('refuses a spec with a URL, a table without source or confidence, or a bad chart', () => {
    const base = JSON.parse(JSON.stringify(examples.find((e) => e.f === 'weekly-usage.json')!.spec));
    expect(() => kit.buildReport({ ...base, tldr: ['see https://example.test/x'] })).toThrow(/URL/);
    const noSource = JSON.parse(JSON.stringify(base));
    noSource.sections[1].blocks[0].source = '';
    expect(() => kit.buildReport(noSource)).toThrow(/source/);
    const noConf = JSON.parse(JSON.stringify(base));
    noConf.sections[1].blocks[0].confidence = 'sure';
    expect(() => kit.buildReport(noConf)).toThrow(/confidence/);
    const badLine = JSON.parse(JSON.stringify(base));
    badLine.sections[0].blocks[2].series[0].values = [1];
    expect(() => kit.buildReport(badLine)).toThrow(/one number per label/);
  });

  it('the validity check catches broken markup', () => {
    const ok = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>t</title></head><body><a href="#a">x</a><p id="a">y</p><br></body></html>';
    expect(val.validateHtml(ok)).toEqual([]);
    expect(val.validateHtml(ok.replace('<p id="a">y</p>', '<p id="a">y'))).not.toEqual([]);
    expect(val.validateHtml(ok.replace('<body>', '<body><p id="a"></p>'))).toContain('duplicate id "a"');
    expect(val.validateHtml(ok.replace('href="#a"', 'href="#zzz"'))).not.toEqual([]);
    expect(val.validateHtml(ok.replace('<!doctype html>', ''))).toContain('missing <!doctype html>');
    expect(val.validateHtml(ok.replace('<br>', '<div><span></div></span>'))).not.toEqual([]);
  });

  it('the external-reference check catches loads', () => {
    for (const bad of ['<link rel="stylesheet" href="a.css">', '<script src="a.js"></script>', '<img src="a.png">', '<style>@import "a.css";</style>', '<a href="//x.test">x</a>', 'see http://x.test']) {
      expect(val.externalReferences(bad), bad).not.toEqual([]);
    }
  });
});
