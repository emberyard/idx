import { describe, expect, it } from 'vitest'
import { geminiSummaryOf } from './gemini-history.js'

describe('geminiSummaryOf (IDX-180: the CLI writes its own session summary)', () => {
  it('reads the newest $set.summary from a JSONL session', () => {
    const text = [
      '{"sessionId":"s","projectHash":"h","kind":"main"}',
      '{"id":"1","timestamp":"t","type":"user","content":"hi"}',
      '{"$set":{"summary":"Fix auth bug in login flow","lastUpdated":"t"}}',
      '{"$set":{"lastUpdated":"t2"}}',
      '{"$set":{"summary":"Fix the login flow","lastUpdated":"t3"}}',
    ].join('\n')
    expect(geminiSummaryOf(text)).toBe('Fix the login flow')
  })
  it('reads a legacy single-JSON file and returns undefined when there is none', () => {
    expect(geminiSummaryOf(JSON.stringify({ sessionId: 's', summary: ' Add dark mode ', messages: [] }, null, 2))).toBe('Add dark mode')
    expect(geminiSummaryOf('{"id":"1","type":"user","content":"a summary of the file"}\n{"$set":{"lastUpdated":"t"}}')).toBeUndefined()
    expect(geminiSummaryOf('')).toBeUndefined()
  })
})
