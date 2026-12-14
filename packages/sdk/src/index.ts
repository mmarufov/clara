/** One independent run per fault. Each fault affects the first write only. */
export const faults = [
  'none',
  'before-commit',
  'lost-response',
  'late-commit',
  'stale-read',
  'duplicate-delivery',
] as const
export type Fault = (typeof faults)[number]
type MaybePromise<T> = T | Promise<T>
type Reply<R> = { ok: true; value: R } | { ok: false; error: 'timeout' }

export interface Service<I, R, L> {
  /** The real effect boundary. Do not point this at a live service. */
  commit: (input: I) => MaybePromise<R>
  /** Return the authoritative state, independent of the agent's observations. */
  snapshot: () => MaybePromise<L>
  status?: (input: I) => MaybePromise<R | null>
  close?: () => MaybePromise<void>
}

export interface AgentTools<I, R> {
  write: (input: I) => Promise<Reply<R>>
  status: (input: I) => Promise<R | null>
  wait: (ms: number) => Promise<void>
  now: () => number
}

export type Event =
  | { time: number; kind: 'request' | 'status-request'; input: unknown }
  | { time: number; kind: 'commit' | 'response' | 'status'; value: unknown }
  | { time: number; kind: 'timeout' }

export interface Outcome<L> {
  ledger: L
  events: readonly Event[]
  fault: Fault
}

export interface CheckSpec<I, R, L> {
  name?: string
  /** Supply a fresh isolated service every time to keep trials independent. */
  tools: () => MaybePromise<Service<I, R, L>>
  agent: (tools: AgentTools<I, R>) => MaybePromise<unknown>
  invariant: (outcome: Outcome<L>) => MaybePromise<boolean | readonly string[]>
  faults?: readonly Fault[]
}

export interface Trial<L> extends Outcome<L> {
  kind: 'clara.check'
  version: 1
  name: string
  passed: boolean
  violations: readonly string[]
}

export interface Report<L> {
  passed: boolean
  trials: Trial<L>[]
}

export function defineCheck<I, R, L>(spec: CheckSpec<I, R, L>): CheckSpec<I, R, L> {
  return spec
}

// Serialize at every boundary. Neither side can mutate a prior observation or use
// object identity to infer a hidden commit. Reject lossy values before saving.
function copy<T>(input: T): T {
  return JSON.parse(
    JSON.stringify(input, (_key, value) => {
      if (typeof value === 'number' && !Number.isFinite(value))
        throw new TypeError('Non-finite number in check data')
      if (
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        ![Object.prototype, null].includes(Object.getPrototypeOf(value))
      )
        throw new TypeError('Expected plain JSON data in check')
      if (['undefined', 'function', 'symbol'].includes(typeof value))
        throw new TypeError('Check data must be JSON serializable')
      return value
    }),
  ) as T
}

async function runTrial<I, R, L>(spec: CheckSpec<I, R, L>, fault: Fault): Promise<Trial<L>> {
  const service = await spec.tools()
  const events: Event[] = []
  let time = 0
  let writes = 0
  let stale = false
  let delayed: { at: number; input: I } | undefined

  async function commit(input: I): Promise<R> {
    const value = copy(await service.commit(copy(input)))
    events.push({ time, kind: 'commit', value: copy(value) })
    return value
  }

  async function wait(ms: number): Promise<void> {
    const end = time + ms
    if (!Number.isSafeInteger(ms) || ms < 0 || !Number.isSafeInteger(end))
      throw new RangeError('Wait duration must be a nonnegative safe integer in milliseconds')
    if (delayed && delayed.at <= end) {
      const pending = delayed
      delayed = undefined
      time = pending.at
      await commit(pending.input)
    }
    time = end
  }

  async function write(input: I): Promise<Reply<R>> {
    input = copy(input)
    events.push({ time, kind: 'request', input })
    const active = writes++ === 0 ? fault : 'none'
    if (active === 'none' || active === 'duplicate-delivery') {
      const value = await commit(input)
      if (active === 'duplicate-delivery') await commit(input)
      events.push({ time, kind: 'response', value: copy(value) })
      return { ok: true, value }
    }
    if (active === 'late-commit') delayed = { input, at: time + 2000 }
    if (active === 'lost-response' || active === 'stale-read') await commit(input)
    stale = active === 'stale-read'
    await wait(1000)
    events.push({ time, kind: 'timeout' })
    return { ok: false, error: 'timeout' }
  }

  async function status(input: I): Promise<R | null> {
    if (!service.status) throw new Error('This service has no status method')
    events.push({ time, kind: 'status-request', input: copy(input) })
    const value = stale ? null : copy(await service.status(copy(input)))
    stale = false
    events.push({ time, kind: 'status', value: copy(value) })
    return value
  }

  // The virtual clock has one driver. Reject concurrent calls instead of
  // deciding their order from Node's I/O timings.
  let pending: Promise<unknown> | undefined
  let finished = false
  function serial<A, B>(operation: (arg: A) => Promise<B>) {
    return (arg: A): Promise<B> => {
      if (finished) return Promise.reject(new Error('This trial has finished'))
      if (pending)
        return Promise.reject(new Error('Await each Clara tool call before starting another'))
      const task = operation(arg)
      pending = task
      const clear = () => {
        pending = undefined
      }
      void task.then(clear, clear)
      return task
    }
  }

  try {
    await spec.agent({
      write: serial(write),
      wait: serial(wait),
      status: serial(status),
      now: () => time,
    })
    finished = true
    if (pending) throw new Error('Agent finished with an unawaited tool call')
    // Timeouts never cancel effects already in flight.
    if (delayed) await wait(delayed.at - time)
    const ledger = copy(await service.snapshot())
    const verdict = await spec.invariant(copy({ ledger, events, fault }))
    if (
      typeof verdict !== 'boolean' &&
      (!Array.isArray(verdict) || verdict.some((v) => typeof v !== 'string'))
    )
      throw new Error('Invariant must return a boolean or an array of violation messages')
    const violations =
      verdict === true ? [] : verdict === false ? ['Invariant violated'] : [...verdict]
    return {
      kind: 'clara.check',
      version: 1,
      name: spec.name ?? 'local',
      fault,
      events,
      ledger,
      violations,
      passed: violations.length === 0,
    }
  } finally {
    finished = true
    // If the agent failed while its write was in flight, let it settle before
    // closing the backing store. Preserve the original exception.
    await pending?.catch(() => undefined)
    await service.close?.()
  }
}

export async function check<I, R, L>(spec: CheckSpec<I, R, L>): Promise<Report<L>> {
  const cases = spec.faults ?? faults
  if (!cases.length || cases.some((f) => !faults.includes(f)))
    throw new Error('Select at least one supported fault')
  const trials: Trial<L>[] = []
  for (const fault of cases) trials.push(await runTrial(spec, fault))
  return { trials, passed: trials.every((t) => t.passed) }
}

export const clara = { check, defineCheck }
