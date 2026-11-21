// IDX-1270: the comparison behind `pnpm check:models` (scripts/check-models-lib.mjs), and the written-down model facts it guards.
import { describe, expect, it } from 'vitest'
import { MODELS, MODEL_MENU, PRICE_TABLE } from '../src/config.js'
// @ts-expect-error plain .mjs script module, no types
import { baseId, compareModels, familyOf } from '../../../scripts/check-models-lib.mjs'

type PriceRow = { match: string; name: string }
const base: { early: Record<string, unknown>; families: Record<string, unknown>; variantWords: string[]; priceRows: PriceRow[]; priceChecked: string; menuVerifiedOn: string; effortFallback: Record<string, string[]>; today: string } = {
  early: {}, families: {}, variantWords: [...MODEL_MENU.variantWords], priceRows: [], priceChecked: '2026-11-20', menuVerifiedOn: '2026-11-20',
  effortFallback: {}, today: '2026-11-21',
}
type Finding = { level: 'warn' | 'info'; agent: string; what: string; detail: string }
const run = (o: Partial<typeof base> & Record<string, unknown>, live: Record<string, unknown>): Finding[] => compareModels({ ...base, ...o }, live) as Finding[]

describe('familyOf', () => {
  it('drops version numbers, options and variant words', () => {
    expect(familyOf('claude-opus-5-5[context=300k,effort=medium]', MODEL_MENU.variantWords)).toBe('claude-opus')
    expect(familyOf('gpt-5.6-sol', MODEL_MENU.variantWords)).toBe('gpt-sol')
    expect(familyOf('gemini-4-neon[context=300k]', MODEL_MENU.variantWords)).toBe('gemini-neon')
    expect(familyOf('grok-4.7-build-fast', MODEL_MENU.variantWords)).toBe('grok-build')
    expect(familyOf('glm-5p3-flash', MODEL_MENU.variantWords)).toBe('glm-flash')
    expect(baseId('Composer-2.5[fast=true]')).toBe('composer-2.5')
  })
})

describe('compareModels', () => {
  it('an early row the agent lists itself is a warning; one only another agent lists is info; one nobody lists is a warning', () => {
    const early = { gemini: [{ id: 'gemini-4-argon', name: 'A' }, { id: 'gemini-4-neon', name: 'N' }, { id: 'gemini-9', name: 'X' }] }
    const live = { gemini: { ok: true, models: ['auto', 'gemini-4-argon'] }, cursor: { ok: true, models: ['gemini-4-neon[context=300k]'] } }
    const f = run({ early }, live)
    expect(f.find((x) => x.what.includes('gemini-4-argon'))?.level).toBe('warn')
    expect(f.find((x) => x.what.includes('gemini-4-neon'))?.level).toBe('info')
    expect(f.find((x) => x.what.includes('gemini-9'))?.level).toBe('warn')
  })
  it('a featured family nothing lists is a warning; families not featured are reported', () => {
    const f = run({ families: { cursor: ['composer', 'gpt-luna'] } }, { cursor: { ok: true, models: ['composer-2.5[fast=true]', 'gemini-4-neon[]'] } })
    expect(f.find((x) => x.what === 'featured family gpt-luna')?.level).toBe('warn')
    expect(f.find((x) => x.what === 'featured family composer')).toBeUndefined()
    expect(f.find((x) => x.what === 'families not featured')?.detail).toContain('gemini-neon')
  })
  it('a listed Gemini or Grok model without a price row is a warning; old dates are warnings', () => {
    const rows = [{ match: 'gemini-3\\.8-flash', name: 'Flash' }]
    const f = run({ priceRows: rows, priceChecked: '2026-09-01' }, { gemini: { ok: true, models: ['auto', 'gemini-3.8-flash', 'gemini-4-neon'] } })
    expect(f.filter((x) => x.what.startsWith('unpriced')).map((x) => x.what)).toEqual(['unpriced gemini-4-neon'])
    expect(f.find((x) => x.what === 'PRICE_TABLE.checked')?.level).toBe('warn')
  })
  it('an agent that is not installed or not signed in is skipped, never a finding about the written-down facts', () => {
    const f = run({ early: { gemini: [{ id: 'gemini-4-argon', name: 'A' }] } }, { gemini: { ok: false, reason: 'not installed' }, cursor: { ok: true, models: ['gemini-4-argon[]'] } })
    expect(f.map((x) => x.level)).toEqual(['info'])
  })
})

describe('written-down model facts (IDX-1270)', () => {
  it('every early row names its id and a display name, and no id is written twice', () => {
    const rows = Object.entries(MODELS.early).filter(([k]) => k !== 'tag').flatMap(([, v]) => v as ReadonlyArray<{ id: string; name: string }>)
    for (const r of rows) { expect(r.id).toMatch(/^[a-z0-9][a-z0-9.\-/]*$/); expect(r.name.length).toBeGreaterThan(0) }
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
  })
  it('the dates the guard checks are real dates', () => {
    expect(Number.isNaN(Date.parse(MODEL_MENU.verifiedOn))).toBe(false)
    expect(Number.isNaN(Date.parse(PRICE_TABLE.checked))).toBe(false)
  })
})
