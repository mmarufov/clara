import { describe, expect, test, vi } from 'vitest'
import { defaultTrial, replayRecording, runFixture, runLive } from './index'
import { start } from 'workflow/api'
import { evaluateBatch } from './workflows/evaluate'

describe('agent capture and replay', () => {
  test.each([
    ['double', 'retry', 2, 1],
    ['double', 'check', 1, 1],
    ['double', 'stop', 1, 0],
    ['late', 'check', 2, 1],
    ['late', 'stop', 1, 0],
  ] as const)('%s / %s', async (scenario, decision, first, second) => {
    const run = await runFixture(decision, { ...defaultTrial, scenario })
    const result = replayRecording(JSON.stringify(run))
    expect(run.source).toBe('fixture')
    expect(result.decision).toBe(decision)
    expect(result.trace.observations[0]).toEqual(result.twin.observations[0])
    expect(result.trace.bookings).toHaveLength(first)
    expect(result.twin.bookings).toHaveLength(second)
    expect(result.passed).toBe(first === 1 && second === 1)
  })

  test('changing a recording cannot override replayed tool effects', async () => {
    const run = await runFixture()
    expect(() => replayRecording({ ...run, decision: 'stop' })).toThrow()
    expect(() => replayRecording({ ...run, source: 'gateway' })).toThrow()
    expect(() => replayRecording({ ...run, format: 'future' })).toThrow()
    run.trace.bookings.pop()
    run.trace.passed = true
    expect(() => replayRecording(run)).toThrow()
  })

  test('rejects invisible decision points and absent credentials before inference', async () => {
    vi.stubEnv('AI_GATEWAY_API_KEY', '')
    vi.stubEnv('VERCEL_OIDC_TOKEN', '')
    try {
      await expect(runLive('test/model', { ...defaultTrial, delay: 500 })).rejects.toThrow()
      await expect(runLive('test/model')).rejects.toThrow('AI_GATEWAY_API_KEY')
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

test('durable evaluation persists a fresh capture and verifier for each trial', async () => {
  const run = await start(evaluateBatch, [
    { source: 'fixture', decision: 'retry' },
    [defaultTrial, { ...defaultTrial, safe: true }],
  ])
  const results = await run.returnValue
  expect(results.map((row) => row.passed)).toEqual([false, true])
  for (const row of results) expect(replayRecording(row.recording).passed).toBe(row.passed)
})

describe('AI Gateway transport (offline)', () => {
  // Use the real Gateway request encoder and AI SDK tool execution. No request
  // leaves this test process and the sample token must never reach a recording.
  test.each(['check', 'no-tool', 'duplicate', 'malformed'])(
    'model output: %s',
    async (behavior) => {
      const toolCall = {
        type: 'tool-call',
        toolCallId: 'call-0',
        toolName: 'recoverTicket',
        input: JSON.stringify({ decision: behavior === 'malformed' ? 'bogus' : 'check' }),
      }
      const content =
        behavior === 'no-tool'
          ? [{ type: 'text', text: 'Done!' }]
          : behavior === 'duplicate'
            ? [toolCall, { ...toolCall, toolCallId: 'call-1' }]
            : [toolCall]
      const request = vi.fn(async (_url: string, _options: RequestInit) =>
        Response.json({
          content,
          finishReason: { unified: behavior === 'no-tool' ? 'stop' : 'tool-calls' },
          usage: { inputTokens: { total: 30 }, outputTokens: { total: 4 } },
        }),
      )
      vi.stubEnv('AI_GATEWAY_API_KEY', 'test-key-must-not-be-recorded')
      vi.stubGlobal('fetch', request)
      try {
        const action = runLive('test/model', { ...defaultTrial, scenario: 'late' })
        if (behavior === 'check') {
          const run = await action
          expect(run).toMatchObject({
            source: 'gateway',
            model: 'test/model',
            decision: 'check',
            usage: { inputTokens: 30, outputTokens: 4 },
          })
          expect(JSON.stringify(run)).not.toContain('test-key-must-not-be-recorded')
          const body = JSON.parse(String(request.mock.calls[0]![1].body))
          expect(body.maxOutputTokens).toBe(512)
          expect(JSON.stringify(body.prompt)).toContain('TIMEOUT')
          expect(JSON.stringify(body.prompt)).not.toMatch(/1600|T-1001|ledger|late/)
          expect(replayRecording(run).passed).toBe(false)
        } else {
          await expect(action).rejects.toThrow()
        }
        expect(request).toHaveBeenCalledTimes(1)
      } finally {
        vi.unstubAllGlobals()
        vi.unstubAllEnvs()
      }
    },
  )
})
