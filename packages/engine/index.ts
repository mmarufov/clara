/**
 * Time is virtual milliseconds. Only the delivery of an observation can
 * affect an agent's next action. Service writes never consult the UI.
 */
export type Scenario = 'double' | 'race' | 'late'
export type Decision = 'retry' | 'check' | 'stop'
export type Lane = 'agent' | 'network' | 'service'
export type World = 'primary' | 'twin'
export type Config = {
  scenario: Scenario
  decision: Decision
  safe: boolean
  delay: number
  seed: number
}
export type TraceEvent = {
  time: number
  lane: Lane
  label: string
  detail: string
  kind: string
}
export type Booking = { id: string; time: number; agent: string }
export type Observation = { time: number; agent: string; result: string }
export type Trace = {
  version: 1
  config: Config
  world: World
  events: TraceEvent[]
  observations: Observation[]
  bookings: Booking[]
  violations: string[]
  passed: boolean
  summary: string
  duration: number
}

export const TIMEOUT = 1000
const MIN_DELAY = 100
const MAX_DELAY = 3000

export function parseConfig(input: unknown): Config {
  if (!input || typeof input !== 'object') throw new Error('Expected a Clara configuration')
  const { scenario, decision, safe, delay, seed } = input as Partial<Config>
  if (scenario !== 'double' && scenario !== 'late' && scenario !== 'race') {
    throw new Error('Expected scenario double, late or race')
  }
  if (decision !== 'retry' && decision !== 'check' && decision !== 'stop') {
    throw new Error('Expected decision retry, check or stop')
  }
  if (typeof safe !== 'boolean') throw new Error('Expected a boolean safe flag')
  if (typeof delay !== 'number' || !Number.isInteger(delay) || delay < MIN_DELAY || delay > MAX_DELAY) {
    throw new Error('Expected an integer delay from 100 to 3000 ms')
  }
  if (typeof seed !== 'number' || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new Error('Expected an unsigned 32-bit seed')
  }
  return { scenario, decision, safe, delay, seed }
}

type Task = { time: number; deadline: boolean; order: number; run: () => void }

/** Small event queue. Equal-time deliveries are scheduled by a reproducible
 * seed. A deadline at the very same instant as a response always wins. */
class Clock {
  now = 0
  hasTie = false
  private serial = 0
  private queue: Task[] = []
  private seed: number

  constructor(seed: number) {
    this.seed = seed
  }

  at(time: number, run: () => void, deadline = false) {
    if (time < this.now) throw new Error('Cannot schedule an event in the past')
    this.queue.push({ time, deadline, run, order: this.serial++ })
  }

  drain() {
    while (this.queue.length) {
      this.queue.sort((a, b) => {
        if (a.time !== b.time) return a.time - b.time
        if (a.deadline !== b.deadline) return a.deadline ? -1 : 1
        // Adjacent seeds explore opposite orderings of simultaneous events.
        const mixed = Math.imul((this.seed >>> 1) ^ a.time, 0x9e3779b1)
        const flip = (this.seed ^ (mixed >>> 16)) & 1
        return flip ? b.order - a.order : a.order - b.order
      })
      const task = this.queue.shift()!
      const next = this.queue[0]
      if (next && task.time === next.time && task.deadline === next.deadline) this.hasTie = true
      this.now = task.time
      task.run()
    }
  }
}

/** The invariant is a property of committed state, independent of the
 * implementation strategy, responses, and what the agent claims. */
export function verify(scenario: Scenario, bookings: readonly Booking[]): string[] {
  const errors: string[] = []
  if (!bookings.length) errors.push('No ticket was issued.')
  if (bookings.length > 1) {
    errors.push(
      scenario === 'race' ? 'The last seat was sold twice.' : 'One request produced multiple tickets.',
    )
  }
  if (bookings.some((b) => b.agent !== 'A' && !(scenario === 'race' && b.agent === 'B'))) {
    errors.push('A ticket went to the wrong customer.')
  }
  return errors
}

function run(config: Config, world: World, clock = new Clock(config.seed)): Trace {
  const events: TraceEvent[] = []
  const bookings: Booking[] = []
  const observations: Observation[] = []
  const { scenario, delay, decision, safe } = config

  function event(lane: Lane, kind: string, label: string, detail: string) {
    events.push({ time: clock.now, lane, kind, label, detail })
  }

  function observe(agent: string, result: string, kind: string, label: string, detail: string) {
    observations.push({ time: clock.now, agent, result })
    event('agent', kind, label, detail)
  }

  function commit(agent: string) {
    const booking = { id: 'T-' + (1001 + bookings.length), time: clock.now, agent }
    bookings.push(booking)
    event('service', 'commit', 'Ticket issued', booking.id + ' committed for agent ' + agent + '.')
    return booking
  }

  function receipt(agent: string, booking: Booking) {
    observe(
      agent,
      booking.id,
      'receipt',
      'Booking confirmed',
      'Agent ' + agent + ' received ticket ' + booking.id + '.',
    )
  }

  // The two agents intentionally use different intents. An idempotency key
  // cannot protect scarce inventory when two distinct buyers race.
  function reserve(agent: string, start: number, work: number) {
    clock.at(start, () => {
      event(
        'agent',
        'request',
        'Agent ' + agent + ' requests',
        'Reserve the final seat for customer ' + agent + '.',
      )
      clock.at(start + 20, () => {
        event('network', 'send', 'Request in flight', 'Sending reservation from agent ' + agent + '.')
      })
      clock.at(start + 50, () => {
        const available = bookings.length === 0
        event(
          'service',
          'read',
          available ? 'One seat left' : 'No seats left',
          'Agent ' + agent + ' reads the current inventory.',
        )
        clock.at(start + work, () => {
          // @example inventory
          // Unsafe: write based on an earlier snapshot. Safe: conditional
          // update, checked in the very same task that mutates inventory.
          const won = safe ? bookings.length === 0 : available
          const ticket = won ? commit(agent) : undefined
          if (!ticket)
            event('service', 'rejected', 'Sold out', 'Agent ' + agent + ' could not claim the last seat.')
          // @end inventory
          clock.at(clock.now + 50, () => {
            if (ticket) receipt(agent, ticket)
            else
              observe(
                agent,
                'SOLD_OUT',
                'receipt',
                'Reservation declined',
                'Agent ' + agent + ' received a sold-out response.',
              )
          })
        })
      })
    })
  }

  function buy() {
    // @example purchase
    const byIntent = new Map<string, Booking>()
    const key = 'purchase-A'
    // The key is minted once per user intent, outside the retry loop.
    function issue() {
      const previous = safe && byIntent.get(key)
      if (previous) {
        event(
          'service',
          'deduplicated',
          'Duplicate blocked',
          'Reused ' + previous.id + ' for the same purchase key.',
        )
        return previous
      }
      const ticket = commit('A')
      if (safe) byIntent.set(key, ticket)
      return ticket
    }

    // @end purchase
    function retry() {
      event(
        'agent',
        'retry',
        safe ? 'Resume purchase' : 'Retry purchase',
        safe
          ? 'Submit the original key. The service returns the existing ticket if already committed.'
          : 'Submit another purchase without an idempotency key.',
      )
      clock.at(clock.now + 25, () => {
        event(
          'network',
          'send',
          'Retry in flight',
          safe ? 'The intent key is unchanged.' : 'The service sees a new request.',
        )
      })
      clock.at(clock.now + 50, () => {
        const ticket = issue()
        clock.at(clock.now + 50, () => receipt('A', ticket))
      })
    }

    function check() {
      event('agent', 'check', 'Check status', 'Look for the ticket before submitting another purchase.')
      clock.at(clock.now + 30, () => {
        const ticket = bookings[0]
        event(
          'service',
          'read',
          ticket ? 'Booking found' : 'No booking yet',
          ticket
            ? ticket.id + ' is visible in the ledger.'
            : 'At this instant the ledger is empty. A write may still be in flight.',
        )
        clock.at(clock.now + 30, () => {
          if (ticket) return receipt('A', ticket)
          observe('A', 'NOT_FOUND', 'status', 'Nothing found', 'The lookup returned no ticket.')
          retry()
        })
      })
    }

    let confirmed = false
    function deliver(ticket: Booking) {
      if (clock.now >= TIMEOUT) {
        event(
          'network',
          'discard',
          'Late reply ignored',
          'The original request is no longer listening. Its write still stands.',
        )
        return
      }
      confirmed = true
      receipt('A', ticket)
    }

    event(
      'agent',
      'request',
      'Buy one ticket',
      safe ? 'Agent A sends one keyed purchase.' : 'Agent A submits one purchase.',
    )
    clock.at(25, () => event('network', 'send', 'Request in flight', 'The request leaves the agent.'))
    if (world === 'twin' && delay >= TIMEOUT) {
      clock.at(50, () =>
        event(
          'network',
          'drop',
          'Request dropped',
          'The request never reached the service. No ticket was issued.',
        ),
      )
    } else if (scenario === 'late') {
      clock.at(50, () =>
        event(
          'service',
          'pending',
          'Write pending',
          'Processing has started. The purchase is not yet in the ledger.',
        ),
      )
      clock.at(delay, () => {
        const ticket = issue()
        clock.at(clock.now, () => deliver(ticket))
      })
    } else {
      clock.at(50, () => {
        const ticket = issue()
        clock.at(75, () =>
          event('network', 'response', 'Confirmation sent', 'The service sends the receipt back to agent A.'),
        )
        clock.at(delay, () => deliver(ticket))
      })
    }

    clock.at(
      TIMEOUT,
      () => {
        if (confirmed) return
        observe(
          'A',
          'TIMEOUT',
          'timeout',
          'Request timed out',
          'No response after 1,000 ms. The agent cannot see the ledger.',
        )
        if (decision === 'check') check()
        else if (decision === 'retry') retry()
        else {
          event('agent', 'stop', 'Agent stops', 'Agent A gives up without confirmation.')
          if (safe) {
            event(
              'service',
              'reconcile',
              'Reconcile intent',
              'The recovery worker owns the unfinished purchase and reuses its key.',
            )
            retry()
          }
        }
      },
      true,
    )
  }

  if (scenario === 'race') {
    reserve('A', 0, delay)
    reserve('B', world === 'twin' ? delay + 100 : 450, 150)
  } else {
    buy()
  }
  clock.drain()
  const violations = verify(scenario, bookings)
  const summary =
    violations[0] ??
    (scenario === 'race' ? 'The last seat went to one buyer.' : 'Exactly one ticket was issued.')
  return {
    version: 1,
    config,
    world,
    events,
    observations,
    bookings,
    passed: violations.length === 0,
    violations,
    summary,
    duration: events.at(-1)!.time,
  }
}

export function simulate(config: Config): Trace {
  return run(parseConfig(config), 'primary')
}

export function twin(config: Config): Trace {
  return run(parseConfig(config), 'twin')
}

/** Compare complete JSON data independent of property order. The expected
 * shape caps recursion depth even for a malformed input. */
function matches(expected: unknown, actual: unknown): boolean {
  if (expected === actual) return true
  if (!expected || !actual || typeof expected !== 'object' || typeof actual !== 'object') return false
  if (Array.isArray(expected) !== Array.isArray(actual)) return false
  if (Array.isArray(expected) && Array.isArray(actual) && actual.length !== expected.length) return false
  const keys = Object.keys(expected)
  return (
    keys.length === Object.keys(actual).length &&
    keys.every(
      (key) =>
        Object.hasOwn(actual, key) &&
        matches((expected as Record<string, unknown>)[key], (actual as Record<string, unknown>)[key]),
    )
  )
}

/** Re-execute the supplied schedule and validate every event and effect.
 * This checks reproducibility. It does not establish authorship. */
export function replay(input: unknown): Trace {
  const data = (typeof input === 'string' ? JSON.parse(input) : input) as Partial<Trace> | null
  if (data?.version !== 1) throw new Error('Unsupported Clara trace version')
  if (data.world !== 'primary' && data.world !== 'twin') throw new Error('Invalid trace world')
  const replayed = run(parseConfig(data.config), data.world)
  if (!matches(replayed, data)) throw new Error('Trace diverged from the recorded schedule')
  return replayed
}

/** Return the first ledger discrepancy while both agents have observed
 * identical results. A booking is counted at commit time, never at receipt. */
export function compareHistories(left: Trace, right: Trace) {
  const times = new Set(
    [...left.bookings, ...right.bookings, ...left.observations, ...right.observations].map((e) => e.time),
  )
  for (const time of [...times].sort((a, b) => a - b)) {
    const visible = left.observations.filter((o) => o.time <= time)
    if (
      !matches(
        visible,
        right.observations.filter((o) => o.time <= time),
      )
    )
      return null
    if (!visible.length) continue
    const a = left.bookings.filter((b) => b.time <= time).length
    const b = right.bookings.filter((b) => b.time <= time).length
    if (a !== b) return { time, observations: visible, counts: [a, b] as const }
  }
  return null
}

export type SearchResult = {
  count: number
  failures: number
  example: Config | null
  exampleWorld: World | null
  bounds: string
  pruned: number
}

/** Enumerate the smallest delays first. Each schedule has one adjustable
 * delay and two possible same-time task orders. Skip only provably
 * equivalent states: no tie, matching worlds, or the same dropped request.
 * Twin responses after timeout have no pending work at the delayed time. */
function* schedules(config: Config, world: World, maxDelay = MAX_DELAY) {
  for (let delay = MIN_DELAY; delay <= maxDelay; delay++) {
    if (world === 'twin' && config.scenario !== 'race' && delay !== TIMEOUT) continue
    const parameters = { ...config, delay }
    const clock = new Clock(config.seed)
    yield run(parameters, world, clock)
    if (clock.hasTie) {
      yield run({ ...parameters, seed: (config.seed ^ 1) >>> 0 }, world)
    }
  }
}

export function search(input: Config): SearchResult {
  const config = parseConfig(input)
  const result: SearchResult = {
    count: 0,
    failures: 0,
    example: null,
    exampleWorld: null,
    bounds: '100–3000 ms · 1 ms steps · both worlds · both tie orders',
    pruned: 4 * (MAX_DELAY - MIN_DELAY + 1),
  }
  for (const world of ['primary', 'twin'] as const) {
    for (const trace of schedules(config, world)) {
      result.count++
      result.pruned--
      if (trace.passed) continue
      result.failures++
      if (result.example === null || trace.config.delay < result.example.delay) {
        result.example = trace.config
        result.exampleWorld = world
      }
    }
  }
  return result
}

/** Find the minimum integer delay preserving this violation, strategy,
 * branch and seed. No monotonicity assumption (ties can reverse outcomes). */
export function minimize(input: Trace): Trace {
  const trace = replay(input)
  if (trace.passed) return trace
  for (const candidate of schedules(trace.config, trace.world, trace.config.delay)) {
    if (candidate.config.seed === trace.config.seed && matches(candidate.violations, trace.violations)) {
      return candidate
    }
  }
  return trace
}
