/**
 * `/btw` — a Claude-Code-style side question for DeepSeek Harness.
 *
 * The command asks the configured one-shot subagent provider (fork by default)
 * a question and renders the answer directly in the command plane. Neither the
 * question nor the answer becomes a model message in the receiving session:
 * the commands registry records only the log-only `command/run` /
 * `command/done` pair, so the main conversation, its token budget, and its
 * prefix cache are untouched.
 *
 * Design doc: docs/DESIGN.md
 *
 * @module dsh-btw
 */

import type { Context } from '@deepseek-ai/cordis'
import type { CommandResult } from '@deepseek-ai/dsh-commands'
// Type-only edges: resolve `ctx.commands` for the optional command child and
// `ctx.subagents` for the required delegation service (same pattern as
// dsh-plan-mode's optional-commands child).
import type {} from '@deepseek-ai/dsh-commands'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-subagent'
import type { SubagentRun } from '@deepseek-ai/dsh-subagent'
import { resolveConfig } from './config.ts'
import type { BtwConfig } from './config.ts'
import { extractText } from './text.ts'

/** The registered slash command name (lowercase, no leading slash). */
export const BTW_COMMAND_NAME = 'btw'

/** Cordis plugin id. */
export const name = 'dsh-btw'

/** The delegation service is required; without it the command cannot answer. */
export const inject = ['subagents']

/** Message shown when the command is invoked without a question. */
const USAGE = 'Usage: /btw <question> — ask a side question; the answer stays out of the main conversation.'

/** Child label persisted with the one-shot session. */
const LABEL = 'btw side question'

/**
 * Human wording for a non-completed stop reason. Unknown reasons fall through
 * to a generic failure because `SubagentStopReason` is merge-extensible.
 */
function stopReasonWording(reason: string): string {
  switch (reason) {
    case 'aborted': return 'was cancelled'
    case 'error': return 'failed'
    case 'max-tokens': return 'hit its token ceiling before finishing'
    case 'refusal': return 'declined the question'
    default: return `failed (stop reason: ${reason})`
  }
}

/** Best-effort readable message from an unknown thrown value. */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Append a preserved partial answer to a failure message, when one exists. */
function withPartial(message: string, output: readonly ContentBlock[]): string {
  const partial = extractText(output)
  return partial === undefined ? message : `${message}\n\nPartial answer:\n${partial}`
}

/**
 * Run one `/btw` invocation to completion: await the child's result **first**,
 * and only after it settles dispose the child.
 *
 * Disposal is strictly ordered after result settlement: `dispose()` cancels
 * remaining child work, so running it concurrently with a pending result
 * kills the turn before it starts (the upstream `settleForegroundRun`
 * pattern — result awaited, then disposal, each failure surfaced rather than
 * swallowed).
 */
async function runBtw(run: SubagentRun): Promise<CommandResult> {
  let execution: PromiseSettledResult<string>
  try {
    execution = { status: 'fulfilled', value: await settleAnswer(run) }
  } catch (error) {
    execution = { status: 'rejected', reason: error }
  }
  let disposal: PromiseSettledResult<void>
  try {
    await run.dispose()
    disposal = { status: 'fulfilled', value: undefined }
  } catch (error) {
    disposal = { status: 'rejected', reason: error }
  }
  if (execution.status === 'rejected') {
    const disposeNote = disposal.status === 'rejected'
      ? ` Dispose also failed: ${errorMessage(disposal.reason)}.`
      : ''
    return { kind: 'error', text: `/btw ${errorMessage(execution.reason)}.${disposeNote}` }
  }
  if (disposal.status === 'rejected') {
    return { kind: 'error', text: `/btw answered but the child dispose failed: ${errorMessage(disposal.reason)}` }
  }
  return { kind: 'success', text: execution.value }
}

/** Extract the visible answer from a child result, mapping failures to errors. */
async function settleAnswer(run: SubagentRun): Promise<string> {
  const result = await run.result
  if (result.stopReason !== 'completed') {
    const message = `the side question ${stopReasonWording(result.stopReason)}.`
    throw new Error(withPartial(message, result.output))
  }
  const text = extractText(result.output)
  if (text === undefined) throw new Error('the side question produced no text')
  return text
}

/**
 * Plugin entry: register the `/btw` command when a command registry is
 * composed. Headless / ACP deployments without the command plane stay
 * unaffected.
 *
 * @param ctx Plugin context (the subagents service is injected).
 * @param config Deployment-owned {@link BtwConfig}; validated fail-loud.
 */
export function apply(ctx: Context, config: unknown = {}): void {
  const resolved = resolveConfig(config)
  // The command child activates only when a command registry is composed.
  ctx.inject(['commands'], (commandCtx) => {
    commandCtx.commands.register({
      name: BTW_COMMAND_NAME,
      description: 'Ask a side question without touching the main conversation',
      input: { hint: '<question>' },
      // `command/run` is a log-only append outside model history, so keeping
      // the raw input preserves auditability at zero token cost.
      recordInput: true,
      handler: async ({ agent, rawInput, signal }): Promise<CommandResult> => {
        const question = rawInput.trim()
        if (question === '') return { kind: 'error', text: USAGE }
        if (signal.aborted) return { kind: 'error', text: '/btw was cancelled before the side question started.' }
        let run: SubagentRun
        try {
          run = await ctx.subagents.start(resolved.provider, {
            label: LABEL,
            prompt: [{ type: 'text', text: question }],
            parent: agent,
            signal,
            ...resolved.persona !== undefined ? { persona: resolved.persona } : {},
          })
        } catch (error) {
          return {
            kind: 'error',
            text: `/btw could not start a "${resolved.provider}" subagent: ${errorMessage(error)}`
              + ` — make sure the matching provider bundle (e.g. @deepseek-ai/dsh-subagent-${resolved.provider}-in-process) is installed and enabled.`,
          }
        }
        return runBtw(run)
      },
    })
  })
}

export { resolveConfig } from './config.ts'
export type { BtwConfig, BtwProvider } from './config.ts'
export { extractText } from './text.ts'
