import { describe, expect, it } from 'vitest'
import { resolveConfig } from '../src/config.ts'

describe('resolveConfig', () => {
  it('defaults to the fork provider', () => {
    expect(resolveConfig({})).toEqual({ provider: 'fork' })
  })

  it('accepts the spawn provider explicitly', () => {
    expect(resolveConfig({ provider: 'spawn' })).toEqual({ provider: 'spawn' })
  })

  it('rejects an unknown provider at load time', () => {
    expect(() => resolveConfig({ provider: 'claude' })).toThrow(/provider/)
  })

  it('rejects a non-lowercase provider (the registry contract is exact names)', () => {
    expect(() => resolveConfig({ provider: 'Fork' })).toThrow(/provider/)
  })

  it('rejects a non-string provider', () => {
    expect(() => resolveConfig({ provider: 1 })).toThrow(/provider/)
  })

  it('rejects unknown config keys so typos fail loud', () => {
    expect(() => resolveConfig({ provder: 'fork' })).toThrow(/unknown/i)
  })

  it('keeps an optional non-empty string persona', () => {
    expect(resolveConfig({ provider: 'fork', persona: 'terse' })).toEqual({
      provider: 'fork',
      persona: 'terse',
    })
  })

  it('rejects an empty persona', () => {
    expect(() => resolveConfig({ persona: '  ' })).toThrow(/persona/)
  })

  it('rejects a non-string persona', () => {
    expect(() => resolveConfig({ persona: 3 })).toThrow(/persona/)
  })
})
