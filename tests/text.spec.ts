import { describe, expect, it } from 'vitest'
import { extractText } from '../src/text.ts'

describe('extractText', () => {
  it('returns undefined for no blocks', () => {
    expect(extractText([])).toBeUndefined()
  })

  it('returns undefined when only reasoning blocks are present', () => {
    expect(extractText([{ type: 'reasoning', text: 'thinking...' }])).toBeUndefined()
  })

  it('joins multiple text blocks with a blank line and drops other kinds', () => {
    const out = extractText([
      { type: 'text', text: 'first' },
      { type: 'reasoning', text: 'hidden' },
      { type: 'text', text: 'second' },
    ])
    expect(out).toBe('first\n\nsecond')
  })

  it('trims surrounding whitespace of the joined answer', () => {
    const out = extractText([
      { type: 'text', text: '  a  ' },
      { type: 'text', text: ' b ' },
    ])
    expect(out).toBe('a\n\nb')
  })

  it('returns undefined when every text block is whitespace-only', () => {
    expect(extractText([{ type: 'text', text: '   ' }])).toBeUndefined()
  })
})
