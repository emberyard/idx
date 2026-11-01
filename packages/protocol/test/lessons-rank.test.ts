import { describe, expect, it } from 'vitest';
import { LESSONS } from '../src/config.js';
import { findContradictions, formatLessonsContext, queryTerms, rankLessons, stem, tokens, type LessonDoc } from '../src/lessons-rank.js';

/** IDX-522: ranked search, the contradiction check and the context text. Fixtures only; no model, no network. */
let n = 0;
const lesson = (title: string, symptom: string, fix: string, over: Partial<LessonDoc> = {}): LessonDoc => {
  n += 1;
  return { id: `l${n}`, title, symptom, fix, tags: [], status: 'active', createdAt: 1_000 + n, ...over };
};
const DAY = 86_400_000;
const ids = (r: Array<{ item: LessonDoc }>): string[] => r.map((x) => x.item.id);

describe('words', () => {
  it('opens contractions, drops punctuation and stems so forms of one word meet', () => {
    expect(tokens("Don't use it; can't")).toEqual(['do', 'not', 'us', 'it', 'cannot']);
    expect(stem('enabled')).toBe(stem('enable'));
    expect(stem('disabling')).toBe(stem('disable'));
    expect(stem('used')).toBe(stem('use'));
    expect(stem('caches')).toBe(stem('cache'));
  });
  it('a search drops stop words unless nothing else is left, and caps the words', () => {
    expect(queryTerms('the docker and the cache')).toEqual(['docker', 'cach']);
    expect(queryTerms('the and')).toEqual([stem('the'), stem('and')]);
    expect(queryTerms(Array.from({ length: 40 }, (_, i) => `word${i}`).join(' '))).toHaveLength(LESSONS.limits.queryWords);
  });
});

describe('rankLessons (BM25)', () => {
  const slow = lesson('Build is slow', 'the docker layer cache is cold', 'warm it');
  const miss = lesson('Docker cache miss', 'every build starts over', 'pin the base image');
  const tagged = lesson('CI minutes', 'runs take long', 'split the job', { tags: ['docker'] });
  const other = lesson('Printer jam', 'paper stuck', 'open the tray');

  it('puts a word in the title ahead of a tag ahead of the text, and leaves out lessons without the word', () => {
    expect(ids(rankLessons([slow, miss, tagged, other], 'docker', 5_000))).toEqual([miss.id, tagged.id, slow.id]);
  });
  it('a word that begins another counts, less than the whole word', () => {
    const whole = lesson('Docker setup', 'x', 'y');
    const longer = lesson('Dockerfile setup', 'x', 'y');
    expect(ids(rankLessons([longer, whole], 'docker', 5_000))).toEqual([whole.id, longer.id]);
  });
  it('a rarer word counts for more than a common one', () => {
    const a = lesson('Cache cache cache', 'cache', 'cache');
    const b = lesson('Cache', 'zebra', 'x');
    const c = lesson('Cache', 'q', 'x');
    expect(ids(rankLessons([a, c, b], 'zebra cache', 5_000))[0]).toBe(b.id);
  });
  it('newer ranks a little higher; a disputed, superseded or false lesson ranks lower', () => {
    const old = lesson('Cache key', 'stale cache', 'hash the lockfile', { createdAt: 1_000 });
    const fresh = lesson('Cache key', 'stale cache', 'hash the lockfile', { createdAt: 1_000 + 90 * DAY });
    const now = 1_000 + 90 * DAY;
    expect(ids(rankLessons([old, fresh], 'cache', now))).toEqual([fresh.id, old.id]);
    for (const status of ['disputed', 'superseded', 'false'] as const) expect(ids(rankLessons([{ ...fresh, status }, old], 'cache', now))).toEqual([old.id, fresh.id]);
    // The boost is bounded: a much better match is never beaten by newness alone.
    const best = lesson('Cache key cache', 'cache cache', 'cache', { createdAt: 1_000 });
    expect(ids(rankLessons([fresh, best], 'cache', now))[0]).toBe(best.id);
  });
  it('no words = active first then newest; words with nothing usable = nothing; the same input gives the same order', () => {
    const f = lesson('F', 's', 'f', { status: 'false' });
    expect(ids(rankLessons([f, slow, miss], '', 5_000))).toEqual([miss.id, slow.id, f.id]);
    expect(rankLessons([slow], '%%', 5_000)).toEqual([]);
    expect(rankLessons([], 'x', 5_000)).toEqual([]);
    const twin1 = lesson('Same', 's', 'f', { createdAt: 7 });
    const twin2 = lesson('Same', 's', 'f', { createdAt: 7 });
    expect(ids(rankLessons([twin2, twin1], 'same', 8))).toEqual(ids(rankLessons([twin1, twin2], 'same', 8)));
  });
});

describe('findContradictions', () => {
  const cache = { ...lesson('Cache for the build', 'build is slow without a cache', 'Enable the cache for the build'), tags: [] as string[] };
  it('flags the same subject with opposite words, naming the pair', () => {
    const hits = findContradictions({ title: 'Cache for the build', symptom: 'the build cache gives stale output', fix: 'Disable the cache for the build' }, [cache]);
    expect(hits).toEqual([{ id: cache.id, score: 1, kind: 'words', words: [stem('disable'), stem('enable')] }]);
  });
  it('flags a negation on one side only', () => {
    const port = lesson('Port already in use', 'EADDRINUSE on 3000', 'Kill the old dev server');
    const hits = findContradictions({ title: 'Port already in use is a zombie', symptom: 'EADDRINUSE on 3000, nothing to kill', fix: "Don't kill the dev server; reap the parent" }, [port]);
    expect(hits).toMatchObject([{ id: port.id, kind: 'negation' }]);
    // Two negations cancel: "never skip" says what "always do" says.
    const both = findContradictions({ title: 'Port already in use', symptom: 'EADDRINUSE on 3000', fix: 'Never leave the old dev server, kill it' }, [lesson('Port already in use', 'EADDRINUSE on 3000', 'Do not keep the old dev server, kill it')]);
    expect(both).toEqual([]);
  });
  it('does not flag agreement, another subject, or lessons that are already settled', () => {
    expect(findContradictions({ title: 'Cache for the build', symptom: 'build slow without cache', fix: 'Enable the build cache' }, [cache])).toEqual([]);
    expect(findContradictions({ title: 'Printer', symptom: 'paper jam in the tray', fix: 'Disable the tray' }, [cache])).toEqual([]);
    for (const status of ['superseded', 'false'] as const) {
      expect(findContradictions({ title: 'Cache for the build', symptom: 'build is slow without a cache', fix: 'Disable the cache for the build' }, [{ ...cache, status }])).toEqual([]);
    }
    expect(findContradictions({ title: '', symptom: 'the and', fix: 'x' }, [cache])).toEqual([]);
  });
  it('lists at most the maximum, best subject match first', () => {
    const many = Array.from({ length: LESSONS.contradiction.maxCandidates + 3 }, () => lesson('Cache for the build', 'build is slow without a cache', 'Enable the cache for the build'));
    const hits = findContradictions({ title: 'Cache for the build', symptom: 'build is slow without a cache', fix: 'Disable the cache for the build' }, many);
    expect(hits).toHaveLength(LESSONS.contradiction.maxCandidates);
  });
});

describe('formatLessonsContext', () => {
  const copy = { header: 'HEAD', problem: 'Problem:', fix: 'Fix:', evidence: 'Evidence:' };
  it('is empty with no lesson, and lists title, problem, fix and evidence names (a reference only for a file, link or commit)', () => {
    expect(formatLessonsContext([], copy)).toBe('');
    const text = formatLessonsContext([{ title: 'Port in use', symptom: 'EADDRINUSE', fix: 'Kill it', evidence: [{ kind: 'file', label: 'server.ts', ref: 'src/server.ts' }, { kind: 'message', label: 'The answer', ref: 'msg-1' }] }], copy);
    expect(text).toBe('HEAD\n\n- Port in use\n  Problem: EADDRINUSE\n  Fix: Kill it\n  Evidence: server.ts (src/server.ts); The answer');
  });
  it('cuts on a lesson boundary at the maximum, always keeping the first', () => {
    const big = (i: number) => ({ title: `T${i}`, symptom: 's'.repeat(LESSONS.context.symptomChars), fix: 'f'.repeat(LESSONS.context.fixChars), evidence: [] });
    const text = formatLessonsContext(Array.from({ length: 30 }, (_, i) => big(i)), copy);
    expect(text.length).toBeLessThanOrEqual(LESSONS.context.maxChars);
    expect(text).toContain('T0');
    expect(text).not.toContain('T29');
  });
});
