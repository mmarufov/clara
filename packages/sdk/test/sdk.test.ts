import { describe, expect, it, vi } from 'vitest'
import { check, clara, defineCheck, faults } from '@clara/sdk'
import { testScenario } from '@clara/sdk/vitest'
import notifications from '../examples/notifications.js'

testScenario('safe booking', {
  scenario: 'double',
  delay: 1600,
  safe: true,
  seed: 1,
  decision: 'retry',
})

describe('SDK', () => {
  it('accepts the documented reminder adapter across all faults', async () => {
    const report = await clara.check({
      tools() {
        const reminders = new Set<string>()
        return {
          commit(id: string) {
            reminders.add(id)
            return { id }
          },
          snapshot: () => [...reminders],
        }
      },
      async agent({ write }) {
        const result = await write('appointment-1')
        if (!result.ok) await write('appointment-1')
      },
      invariant: ({ ledger }) => ledger.length === 1 && ledger[0] === 'appointment-1',
    })
    expect(report).toBeReliable()
    expect(report.trials).toHaveLength(6)
  })

  it('exposes failures the status-check workaround misses and replays precisely', async () => {
    const first = await clara.check(notifications)
    const second = await check(notifications)
    expect(first).toEqual(second)
    expect(first.trials.map((t) => t.fault)).toEqual(faults)
    expect(first.trials.filter((t) => !t.passed).map((t) => t.fault)).toEqual([
      'late-commit',
      'stale-read',
      'duplicate-delivery',
    ])
    expect(() => expect(first).toBeReliable()).toThrow('Expected one email, got 2')
    expect(
      first.trials.find((t) => t.fault === 'late-commit')?.events.map((e) => [e.kind, e.time]),
    ).toEqual([
      ['request', 0],
      ['timeout', 1000],
      ['status-request', 1000],
      ['status', 1000],
      ['request', 1000],
      ['commit', 1000],
      ['response', 1000],
      ['commit', 2000],
    ])
  })

  it('leaves no observation that tells the agent pre-commit loss from a lost response', async () => {
    const result = await check({
      ...notifications,
      faults: ['before-commit', 'lost-response'],
      async agent({ write }) {
        const result = await write({ intentId: 'a', subject: 'Welcome!', to: 'sam@example.test' })
        expect(result).toEqual({ ok: false, error: 'timeout' })
      },
    })
    const observations = result.trials.map((t) => t.events.filter((e) => e.kind !== 'commit'))
    expect(observations[0]).toEqual(observations[1])
    expect(result.trials.map((t) => t.ledger.length)).toEqual([0, 1])
  })

  it('wait advances virtual time and delayed commit before a status read', async () => {
    const report = await check({
      ...notifications,
      faults: ['late-commit'],
      async agent({ write, status, wait, now }) {
        const input = { intentId: 'signup', subject: 'Welcome!', to: 'sam@example.test' }
        await write(input)
        expect(await status(input)).toBeNull()
        expect(now()).toBe(1000)
        await wait(1000)
        expect(await status(input)).toEqual({ messageId: 1 })
        expect(now()).toBe(2000)
      },
    })
    expect(report).toBeReliable()
  })

  it('preserves evidence across mutation by the agent, service and verifier', async () => {
    const spec = defineCheck<{ value: number }, { count: number }, number[]>({
      faults: ['duplicate-delivery'],
      tools() {
        const state: number[] = []
        return {
          commit(request) {
            state.push(request.value)
            request.value = 0
            return { count: state.length }
          },
          snapshot: () => state,
        }
      },
      async agent({ write }) {
        const reply = await write({ value: 1 })
        if (reply.ok) reply.value.count = 100
      },
      invariant({ ledger }) {
        ledger.length = 0
        return false
      },
    })
    const result = await check(spec)
    const first = result.trials[0]!
    expect(first.ledger).toEqual([1, 1])
    expect(first.events[0]).toMatchObject({ input: { value: 1 } })
    expect(first.events.at(-1)).toMatchObject({ value: { count: 1 } })
    expect(first.passed).toBe(false)
  })

  it('fails closed on empty cases and invalid inputs', async () => {
    await expect(check({ ...notifications, faults: [] })).rejects.toThrow('fault')
    await expect(check({ ...notifications, agent: ({ wait }) => wait(-1) })).rejects.toThrow('Wait')
    await expect(check({ ...notifications, invariant: () => undefined as never })).rejects.toThrow(
      'Invariant',
    )
  })

  it('rejects overlapping writes and drains the active one before closing', async () => {
    const events: string[] = []
    await expect(
      check({
        tools: () => ({
          async commit(input: string) {
            await new Promise((resolve) => setTimeout(resolve, 5))
            events.push(input)
            return input
          },
          snapshot: () => events,
          close() {
            events.push('closed')
          },
        }),
        agent: ({ write }) => Promise.all([write('first'), write('second')]),
        invariant: () => true,
      }),
    ).rejects.toThrow('Await each Clara tool')
    expect(events).toEqual(['first', 'closed'])
  })

  it('closes a service even when its agent crashes', async () => {
    const close = vi.fn()
    await expect(
      check({
        ...notifications,
        tools: async () => ({ ...(await notifications.tools()), close }),
        agent() {
          throw new Error('agent crash')
        },
      }),
    ).rejects.toThrow('agent crash')
    expect(close).toHaveBeenCalledOnce()
  })
})
