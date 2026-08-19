/**
 * Configuration for the dsh-btw plugin.
 *
 * Validation is fail-loud at plugin load: a misspelled key or an unsupported
 * provider throws instead of being silently ignored, matching the harness
 * convention used by `@deepseek-ai/dsh-plan-mode`.
 *
 * @module dsh-btw/config
 */

/** Which one-shot subagent provider answers `/btw` questions. */
export type BtwProvider = 'fork' | 'spawn'

/** Deployment-owned `/btw` configuration. */
export interface BtwConfig {
  /**
   * One-shot subagent provider that answers the side question.
   *
   * - `fork` (default): the child is seeded with the main session's
   *   completed-turn prefix, so answers are aware of the ongoing task.
   * - `spawn`: a fresh child with no parent history — fully isolated.
   *
   * In both cases the answer never enters the main conversation.
   */
  readonly provider: BtwProvider
  /** Optional persona applied to the child (supported by fork/spawn). */
  readonly persona?: string
}

const KNOWN_KEYS: readonly string[] = ['provider', 'persona']

/**
 * Validate and detach a raw plugin config into a {@link BtwConfig}.
 *
 * The input is untrusted deployment data, so the boundary is deliberately
 * loose (`unknown`) and every field is checked before use.
 *
 * @param config Raw plugin config (defaults apply when absent).
 * @returns A validated config copy.
 * @throws When `provider` is not `fork`/`spawn`, `persona` is not a non-empty
 *   string, or an unknown key is present.
 */
export function resolveConfig(config: unknown = {}): BtwConfig {
  const raw = (typeof config === 'object' && config !== null ? config : {}) as Record<string, unknown>
  const provider = raw['provider'] === undefined ? 'fork' : raw['provider']
  if (provider !== 'fork' && provider !== 'spawn') {
    throw new Error(`BtwConfig.provider must be "fork" or "spawn", got ${JSON.stringify(provider)}`)
  }
  const unknown = Object.keys(raw).filter(key => !KNOWN_KEYS.includes(key))
  if (unknown.length > 0) {
    throw new Error(`BtwConfig has unknown key(s) ${unknown.join(', ')} — config is { provider, persona }`)
  }
  if (raw['persona'] === undefined) return { provider }
  const persona = raw['persona']
  if (typeof persona !== 'string' || persona.trim() === '') {
    throw new Error('BtwConfig.persona must be a non-empty string when present')
  }
  return { provider, persona }
}
