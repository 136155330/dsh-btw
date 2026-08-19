import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandDefinition, CommandId, CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import type { SubagentRun, SubagentStartRequest } from '@deepseek-ai/dsh-subagent'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BTW_COMMAND_NAME, apply } from '../src/index.ts'
import type { BtwConfig } from '../src/config.ts'

/** Recorded shape of one `ctx.subagents.start(provider, request)` call. */
interface StartCall {
  provider: string
  request: SubagentStartRequest
}

/** A configurable fake one-shot run. */
function makeRun(result: Partial<{ output: Array<{ type: string, text: string }>, stopReason: string }>, disposeImpl?: () => Promise<void>): SubagentRun {
  return {
    id: 'sess-child-1',
    localAgent: undefined,
    result: Promise.resolve({
      output: result.output ?? [{ type: 'text', text: 'the answer' }],
      stopReason: result.stopReason ?? 'completed',
    }),
    dispose: disposeImpl ?? (() => Promise.resolve()),
  } as unknown as SubagentRun
}

/** Mount the plugin against minimal in-memory services and return probes. */
function mount(options: {
  config?: BtwConfig
  withCommands?: boolean
  start?: (provider: string, request: SubagentStartRequest) => Promise<SubagentRun>
} = {}) {
  const withCommands = options.withCommands ?? true
  let definition: CommandDefinition | undefined
  const starts: StartCall[] = []
  const start = options.start ?? (async (provider: string, request: SubagentStartRequest) => {
    starts.push({ provider, request })
    return makeRun({})
  })
  const agent = {} as Agent
  const controller = new AbortController()

  const childCtx = {
    commands: {
      register(def: CommandDefinition): () => void {
        definition = def
        return () => { definition = undefined }
      },
    },
  }
  const ctx = {
    inject: (names: readonly string[], callback: (ctx: unknown) => void): void => {
      // A commands-less deployment (headless/ACP) never activates the child.
      if (withCommands && names.includes('commands')) callback(childCtx)
    },
    subagents: { start },
  } as unknown as Context

  apply(ctx, options.config)

  const invoke = (rawInput: string): Promise<CommandResult> | CommandResult => {
    if (definition === undefined) throw new Error('command not registered')
    const invocation: CommandInvocation = {
      commandId: 'cmd-1' as CommandId,
      agent,
      rawInput,
      signal: controller.signal,
    }
    return definition.handler(invocation)
  }

  return { definition: () => definition, invoke, starts, agent, controller }
}

let logged: string[]
beforeEach(() => { logged = [] })

describe('plugin registration', () => {
  it('registers a btw command with discovery metadata', () => {
    const h = mount()
    const def = h.definition()
    expect(def).toBeDefined()
    expect(def?.name).toBe(BTW_COMMAND_NAME)
    expect(def?.name).toBe('btw')
    expect(def?.description.length).toBeGreaterThan(0)
    expect(def?.input?.hint).toContain('question')
  })

  it('stays inert in a commands-less deployment instead of failing', () => {
    const h = mount({ withCommands: false })
    expect(h.definition()).toBeUndefined()
  })
})

describe('handler behavior', () => {
  it('rejects empty input with usage guidance and never starts a child', async () => {
    const h = mount()
    const out = await h.invoke('   ')
    expect(out.kind).toBe('error')
    if (out.kind === 'error') expect(out.text).toContain('Usage')
    expect(h.starts).toHaveLength(0)
  })

  it('answers through a fork child and renders its text directly', async () => {
    const h = mount()
    const out = await h.invoke(' what is a mutex?')
    expect(out.kind).toBe('success')
    if (out.kind === 'success') expect(out.text).toBe('the answer')
    expect(h.starts).toHaveLength(1)
    const call = h.starts[0]!
    expect(call.provider).toBe('fork')
    expect(call.request.prompt).toEqual([{ type: 'text', text: 'what is a mutex?' }])
    expect(call.request.parent).toBe(h.agent)
    expect(call.request.signal).toBe(h.controller.signal)
    expect(call.request.label).toContain('btw')
  })

  it('honors the spawn provider from config', async () => {
    const h = mount({ config: { provider: 'spawn' } })
    await h.invoke('q')
    expect(h.starts[0]?.provider).toBe('spawn')
  })

  it('passes persona through only when configured', async () => {
    const withPersona = mount({ config: { provider: 'fork', persona: 'terse' } })
    await withPersona.invoke('q')
    expect(withPersona.starts[0]?.request.persona).toBe('terse')

    const without = mount()
    await without.invoke('q')
    expect(without.starts[0]?.request.persona).toBeUndefined()
  })

  it('fails loud with a partial answer when the child failed', async () => {
    const h = mount({
      start: async (provider, request) => {
        h.starts.push({ provider, request })
        return makeRun({ output: [{ type: 'text', text: 'partial…' }], stopReason: 'error' })
      },
    })
    const out = await h.invoke('q')
    expect(out.kind).toBe('error')
    if (out.kind === 'error') {
      expect(out.text).toContain('failed')
      expect(out.text).toContain('partial…')
    }
  })

  it.each([
    ['aborted', /cancel/i],
    ['max-tokens', /token/i],
    ['refusal', /declin/i],
    ['weird-future-reason', /fail/i],
  ])('maps stopReason %s to an error result', async (stopReason, pattern) => {
    const h = mount({
      start: async (provider, request) => {
        h.starts.push({ provider, request })
        return makeRun({ stopReason })
      },
    })
    const out = await h.invoke('q')
    expect(out.kind).toBe('error')
    if (out.kind === 'error') expect(out.text).toMatch(pattern)
  })

  it('reports a readable error when the provider bundle is missing', async () => {
    const h = mount({
      start: async () => {
        throw new Error('no subagent provider registered for "fork"')
      },
    })
    const out = await h.invoke('q')
    expect(out.kind).toBe('error')
    if (out.kind === 'error') expect(out.text).toContain('fork')
  })

  it('answers cancelled without starting a child when the signal already aborted', async () => {
    const h = mount()
    h.controller.abort()
    const out = await h.invoke('q')
    expect(out.kind).toBe('error')
    if (out.kind === 'error') expect(out.text).toMatch(/cancel/i)
    expect(h.starts).toHaveLength(0)
  })

  it('treats an answer without visible text as an error, not empty success', async () => {
    const h = mount({
      start: async (provider, request) => {
        h.starts.push({ provider, request })
        return makeRun({ output: [{ type: 'reasoning', text: 'internal' }], stopReason: 'completed' })
      },
    })
    const out = await h.invoke('q')
    expect(out.kind).toBe('error')
    if (out.kind === 'error') expect(out.text).toMatch(/no text/i)
  })

  it('surfaces a dispose failure instead of swallowing it', async () => {
    const h = mount({
      start: async (provider, request) => {
        h.starts.push({ provider, request })
        return makeRun({}, () => Promise.reject(new Error('dispose boom')))
      },
    })
    const out = await h.invoke('q')
    expect(out.kind).toBe('error')
    if (out.kind === 'error') {
      expect(out.text).toContain('dispose')
      expect(out.text).toContain('boom')
    }
  })

  it('always disposes the child run on the success path', async () => {
    const dispose = vi.fn(() => Promise.resolve())
    const h = mount({
      start: async (provider, request) => {
        h.starts.push({ provider, request })
        return makeRun({}, dispose)
      },
    })
    await h.invoke('q')
    expect(dispose).toHaveBeenCalledTimes(1)
  })

  it('never disposes while the child result is still pending (regression: parallel dispose killed the turn)', async () => {
    let settleResult!: (value: { output: Array<{ type: string, text: string }>, stopReason: string }) => void
    const result = new Promise<{ output: Array<{ type: string, text: string }>, stopReason: string }>(resolve => {
      settleResult = resolve
    })
    const dispose = vi.fn(() => Promise.resolve())
    const h = mount({
      start: async (provider, request) => {
        h.starts.push({ provider, request })
        return { id: 's1', localAgent: undefined, result, dispose } as unknown as SubagentRun
      },
    })
    const pending = h.invoke('q')
    // Let every pending microtask drain: dispose must not have run while the
    // child's result is unsettled, or the real child's turn is killed.
    await new Promise<void>(resolve => setTimeout(resolve, 20))
    expect(dispose).not.toHaveBeenCalled()
    settleResult({ output: [{ type: 'text', text: 'late answer' }], stopReason: 'completed' })
    const out = await pending
    expect(out.kind).toBe('success')
    if (out.kind === 'success') expect(out.text).toBe('late answer')
    expect(dispose).toHaveBeenCalledTimes(1)
  })
})
