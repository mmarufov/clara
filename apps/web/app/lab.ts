import { type Config, type Scenario, type Decision, type Trace, parseConfig } from '@clara/engine'

// A fictional face value for the UI. The engine models issued tickets only.
export const PRICE = 120
export const totalPrice = (count: number) => '$' + PRICE * count
export const examples: Record<
  Scenario,
  { title: string; description: string; delay: string; fix: string; hint: string }
> = {
  double: {
    title: 'Double booking',
    description: `An AI agent is buying one $${PRICE} festival ticket. Can you keep it from paying twice?`,
    delay: 'Response delay',
    fix: 'Safe retries',
    hint: 'Reuse the same purchase ID on every attempt.',
  },
  race: {
    title: 'The last seat',
    description: 'Two AI agents want the last festival ticket. Can you prevent a double sale?',
    delay: 'Write delay',
    fix: 'Atomic booking',
    hint: 'Check and reserve the seat in a single operation.',
  },
  late: {
    title: 'Late confirmation',
    description: 'A purchase is still processing. Can you trust an empty order history?',
    delay: 'Commit delay',
    fix: 'Safe retries',
    hint: 'Link pending requests to the original purchase ID.',
  },
}
export const scenarios = Object.keys(examples) as Scenario[]
export const defaults: Config = {
  scenario: 'double',
  decision: 'retry',
  safe: false,
  delay: 1600,
  seed: 1,
}
export const decisions = ['retry', 'check', 'stop'] as const
export const labels: Record<Decision, string> = {
  retry: 'Retry',
  check: 'Check status',
  stop: 'Give up',
}
export type View = 'ready' | 'primary' | 'twin' | 'compare'
export const ms = (time: number) => Math.round(time).toLocaleString('en-US') + ' ms'
export function encode(config: Config, view: View, cursor?: number) {
  return (
    '#' +
    new URLSearchParams({
      ...config,
      ...(cursor === undefined ? {} : { at: String(Math.floor(cursor)) }),
      seed: String(config.seed),
      delay: String(config.delay),
      safe: String(+config.safe),
      view,
    }).toString()
  )
}
export function decode(hash: string): { config: Config; view: View; cursor?: number } {
  const p = new URLSearchParams(hash.slice(1))
  const view = p.get('view')
  const cursor = p.has('at') ? Number(p.get('at')) : undefined
  if (
    (view !== 'ready' && view !== 'primary' && view !== 'twin' && view !== 'compare') ||
    (cursor !== undefined && (!Number.isSafeInteger(cursor) || cursor < 0)) ||
    !p.has('seed') ||
    !['0', '1'].includes(p.get('safe') || '')
  )
    throw Error('Invalid experiment link')
  return {
    view,
    cursor,
    config: parseConfig({
      scenario: p.get('scenario'),
      decision: p.get('decision'),
      delay: Number(p.get('delay')),
      seed: Number(p.get('seed')),
      safe: p.get('safe') === '1',
    }),
  }
}
export function download(name: string, contents: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(
    new Blob([contents], { type: name.endsWith('json') ? 'application/json' : 'text/plain' }),
  )
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1500)
}

export function historyLabel({ config, world }: Trace) {
  if (config.scenario === 'race') {
    if (world === 'twin') return 'Sequential requests'
    return config.delay < 450 ? 'Staggered requests' : 'Overlapping requests'
  }
  if (world === 'twin') return 'Request lost'
  return config.scenario === 'late' ? 'Write delayed' : 'Reply delayed'
}

type Presentation = {
  trace: Trace
  current?: import('@clara/engine').TraceEvent
  ready: boolean
  done: boolean
  compare: boolean
  failed: boolean
  timed: boolean
  playing: boolean
}
export function explain({
  trace,
  current,
  ready,
  done,
  compare,
  failed,
  timed,
  playing,
}: Presentation) {
  const { config } = trace
  const isRace = config.scenario === 'race'
  if (ready) {
    if (timed)
      return {
        badge: 'Decision needed',
        title: 'Request timed out',
        body: 'No confirmation after 1 second. What should the agent do?',
      }
    if (isRace)
      return {
        badge: 'Ready',
        title: 'One seat, two buyers',
        body: 'Can both agents claim the same seat?',
      }
    return {
      badge: 'Ready',
      title: 'A fast connection',
      body: 'The box office replies before the 1-second timeout.',
    }
  }
  if (!done)
    return {
      badge: playing ? 'Simulating' : 'Paused',
      title: current?.label,
      body: current?.detail,
    }
  const badge = failed ? 'Failure detected' : 'Verified'
  if (!compare)
    return {
      badge,
      title: trace.summary,
      body: isRace
        ? 'Only one buyer can have the last seat.'
        : `${timed ? historyLabel(trace) + ' · ' : ''}${trace.bookings.length} issued · ${totalPrice(trace.bookings.length)} total`,
    }
  if (!failed) {
    let body = 'The agent only retried when it found no ticket on file.'
    if (config.safe) body = 'The box office uses the same order ID to issue just one ticket.'
    if (isRace)
      body = config.safe
        ? 'Checking and reserving in one step keeps the second buyer out.'
        : 'The buyers reached the seat at different times.'
    return { badge, title: 'One ticket in both histories', body }
  }
  if (isRace)
    return {
      badge,
      title: 'One seat sold twice',
      body: 'Both buyers saw the same seat before either reserved it.',
    }
  if (config.decision === 'stop')
    return {
      badge,
      title: 'Giving up can cost you the ticket',
      body: 'If the order never reached the box office, the agent leaves empty-handed.',
    }
  return {
    badge,
    title: `Two tickets, ${totalPrice(1)} over budget`,
    body:
      config.scenario === 'late'
        ? 'The first order was still processing when the agent tried again.'
        : 'The box office had already issued the ticket. Retrying bought another.',
  }
}
