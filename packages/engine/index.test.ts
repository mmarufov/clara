import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  compareHistories,
  minimize,
  parseConfig,
  replay,
  search,
  simulate,
  twin,
  verify,
  type Config,
  type Trace,
} from './index.js'

const initial: Config = { scenario: 'double', decision: 'retry', safe: false, delay: 1600, seed: 1 }

describe('what the agent can know', () => {
  it('gives identical timeouts for a committed write and a dropped request', () => {
    const [a, b] = [simulate(initial), twin(initial)]
    expect(compareHistories(a, b)).toEqual({
      time: 1000,
      observations: [{ time: 1000, agent: 'A', result: 'TIMEOUT' }],
      counts: [1, 0],
    })
    expect(a.bookings.map((b) => b.time)).toEqual([50, 1050])
    expect(b.bookings.map((b) => b.time)).toEqual([1050])
    expect(a.observations.at(-1)?.result).toBe('T-1002')
    expect(a.passed).toBe(false)
    expect(b.passed).toBe(true)
  })

  it('deadlines take precedence over replies at exactly the same time', () => {
    for (const delay of [999, 1000, 1001]) {
      const trace = simulate({ ...initial, delay })
      expect(trace.observations[0]?.result).toBe(delay < 1000 ? 'T-1001' : 'TIMEOUT')
      expect(trace.bookings).toHaveLength(delay < 1000 ? 1 : 2)
    }
  })

  it('a status check can recover a lost response, but it cannot rule out a later commit', () => {
    const readFirst: Config = { ...initial, decision: 'check' }
    expect(simulate(readFirst).passed).toBe(true)
    expect(twin(readFirst).passed).toBe(true)
    const pending: Config = { ...readFirst, scenario: 'late' }
    const a = simulate(pending)
    const b = twin(pending)
    expect(a.observations.map((o) => o.result)).toEqual(['TIMEOUT', 'NOT_FOUND', 'T-1001'])
    expect(a.observations).toEqual(b.observations)
    expect(compareHistories(a, b)?.counts).toEqual([2, 1])
    expect(a.bookings.map((b) => b.time)).toEqual([1110, 1600])
    expect(a.passed).toBe(false)
    expect(b.passed).toBe(true)
    expect(compareHistories(a, a)).toBeNull()
  })

  it('can fail without producing a duplicate', () => {
    const stop: Config = { ...initial, decision: 'stop' }
    expect(simulate(stop).bookings).toHaveLength(1)
    expect(twin(stop).bookings).toHaveLength(0)
    expect(twin(stop).passed).toBe(false)
    expect(twin({ ...stop, safe: true }).passed).toBe(true)
  })

  it('uses one stable intent key for recovery, regardless of which write wins', () => {
    for (const scenario of ['double', 'late'] as const) {
      const trace = simulate({ ...initial, scenario, safe: true })
      expect(trace.bookings).toHaveLength(1)
      expect(trace.events.filter((e) => e.kind === 'deduplicated')).toHaveLength(1)
      expect(trace.observations.at(-1)?.result).toBe(trace.bookings[0]?.id)
    }
  })
})

describe('concurrent reservations', () => {
  it('an overlap can sell one seat twice even when the customers have distinct intents', () => {
    const race: Config = { ...initial, scenario: 'race' }
    const both = simulate(race)
    expect(both.bookings.map((b) => b.agent)).toEqual(['B', 'A'])
    expect(both.passed).toBe(false)
    expect(twin(race).bookings.map((b) => b.agent)).toEqual(['A'])
    const serializable = simulate({ ...race, safe: true })
    expect(serializable.bookings.map((b) => b.agent)).toEqual(['B'])
    expect(serializable.observations.at(-1)?.result).toBe('SOLD_OUT')
  })

  it('can choose either order when the read and write coincide', () => {
    const tie: Config = { ...initial, scenario: 'race', delay: 500 }
    const outcomes = [0, 1].map((seed) => simulate({ ...tie, seed }).passed)
    expect(new Set(outcomes)).toEqual(new Set([false, true]))
  })
})

describe('bounded search and minimization', () => {
  it.each(['double', 'late', 'race'] as const)(
    'the corrected %s passes the complete timing matrix',
    (scenario) => {
      for (const decision of ['retry', 'check', 'stop'] as const) {
        const config = { ...initial, scenario, decision, safe: true }
        const results = search(config)
        expect(results.count).toBeGreaterThanOrEqual(2901)
        expect(results.count + results.pruned).toBe(2901 * 2 * 2)
        expect(results.failures).toBe(0)
        expect(results.example).toBeNull()
        expect(results.exampleWorld).toBeNull()
      }
    },
  )

  it('uses the opposite tie order to shrink a race, and preserves the seed when minimizing a recording', () => {
    const config: Config = { ...initial, scenario: 'race' }
    const { example, exampleWorld } = search(config)
    expect(exampleWorld).toBe('primary')
    expect(example?.delay).toBe(500)
    expect(simulate(example!).passed).toBe(false)
    const reduced = minimize(simulate(config))
    expect(reduced.config).toEqual({ ...config, delay: 501 })
    expect(replay(reduced).passed).toBe(false)
  })

  it('identifies violations that only occur in the twin', () => {
    const config: Config = { ...initial, decision: 'stop' }
    const { example, exampleWorld } = search(config)
    expect(exampleWorld).toBe('twin')
    expect(example?.delay).toBe(1000)
    expect(minimize(twin(config))).toEqual(twin(example!))
  })

  it('matches naive enumeration at all 2,901 delay values in both worlds for a late status lookup', () => {
    const config: Config = { ...initial, scenario: 'late', decision: 'check' }
    let earliest = Infinity
    for (let delay = 100; delay <= 3000; delay++) {
      for (const seed of [0, 1]) {
        for (const run of [simulate, twin]) {
          const trace = run({ ...config, seed, delay })
          if (!trace.passed) earliest = Math.min(earliest, delay)
        }
      }
    }
    expect(search(config).example?.delay).toBe(earliest)
    expect(earliest).toBe(1030)
  })
})

describe('trace integrity', () => {
  it('checks side effects independently, including negative and alternative valid controls', () => {
    const baseline = simulate({ ...initial, safe: true })
    const alternate = simulate({ ...initial, decision: 'check' })
    expect(verify('double', baseline.bookings)).toEqual([])
    expect(verify('double', alternate.bookings)).toEqual([])
    expect(verify('double', [{ agent: 'B', time: 50, id: 'T-1001' }])).not.toEqual([])
    expect(verify('double', [])).not.toEqual([])
    // A faulty verifier accepts the receipt and ignores how many tickets exist.
    const broken = (t: Trace) => t.observations.some((o) => o.result.startsWith('T-'))
    const counterexample = simulate(initial)
    expect(broken(counterexample)).toBe(true)
    expect(verify('double', counterexample.bookings)).not.toEqual([])
  })

  it('replays the exact same events and ledger in both worlds', () => {
    const settings = fc.record({
      scenario: fc.constantFrom('double', 'race', 'late'),
      decision: fc.constantFrom('retry', 'check', 'stop'),
      seed: fc.integer({ min: 0, max: 0xffffffff }),
      delay: fc.integer({ min: 100, max: 3000 }),
      safe: fc.boolean(),
    })
    fc.assert(
      fc.property(settings, (config) => {
        for (const run of [simulate, twin]) {
          const trace = run(config)
          expect(replay(JSON.stringify(trace))).toEqual(trace)
          expect(trace.duration).toBe(trace.events.at(-1)?.time)
          expect(trace.events.every((e, i) => e.time >= (trace.events[i - 1]?.time ?? 0))).toBe(true)
          expect(trace.bookings.map((b) => b.time)).toEqual(
            trace.events.filter((e) => e.kind === 'commit').map((e) => e.time),
          )
          if (config.safe) expect(trace.bookings).toHaveLength(1)
        }
      }),
      { seed: 31, numRuns: 200 },
    )
  })

  it('rejects unsupported versions and mutations to the recorded verdict, events or outcomes', () => {
    const trace = simulate(initial)
    expect(() => replay({ ...trace, version: 2 })).toThrow(/version/)
    expect(() => replay({ ...trace, world: 'unknown' })).toThrow(/world/)
    expect(() => replay({ ...trace, passed: true })).toThrow(/diverged/)
    expect(() => replay({ ...trace, events: trace.events.slice(1) })).toThrow(/diverged/)
    expect(() => replay({ ...trace, bookings: [] })).toThrow(/diverged/)
    expect(() => replay({ ...trace, observations: [] })).toThrow(/diverged/)
    expect(() => replay({ ...trace, config: { ...initial, delay: 1200 } })).toThrow(/diverged/)
  })

  it('rejects invalid schedule values before running', () => {
    for (const invalid of [
      { delay: 1 },
      { delay: 3001 },
      { delay: NaN },
      { seed: -1 },
      { seed: 0x100000000 },
      { seed: 2.5 },
      { scenario: 'other' },
      { decision: 'anything' },
      { safe: 'true' },
    ])
      expect(() => parseConfig({ ...initial, ...invalid })).toThrow()
  })
})

// Raw matrix, before pruning equivalent schedules. Count committed records
// directly so a broken result.passed or search() cannot conceal a violation.
describe('full virtual-time matrix', () => {
  const cases: [Config['scenario'], Config['decision'], number][] = [
    ['double', 'retry', 4002], // 2 seeds × delays 1000…3000, primary only
    ['double', 'check', 0],
    ['double', 'stop', 4002], // same timing, dropped request only
    ['late', 'retry', 4002],
    ['late', 'check', 3941], // after 1030 ms, plus one tie ordering
    ['late', 'stop', 4002],
    ['race', 'retry', 5001], // after 500 ms, plus one tie ordering
  ]
  it.each(cases)('%s / %s compares both policies on 11,604 schedules', (scenario, decision, expected) => {
    for (const safe of [false, true]) {
      let failures = 0
      let earliest: number | undefined
      let count = 0
      for (let delay = 100; delay <= 3000; delay++) {
        for (const seed of [0, 1]) {
          const config = { scenario, decision, safe, delay, seed }
          for (const trace of [simulate(config), twin(config)]) {
            count++
            if (trace.bookings.length !== 1) {
              failures++
              earliest ??= delay
            }
          }
        }
      }
      expect(count).toBe(11604)
      expect(failures).toBe(safe ? 0 : expected)
      const scan = search({ ...initial, scenario, decision, safe })
      expect(scan.example?.delay).toBe(earliest)
    }
  })
})
