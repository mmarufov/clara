import {
  Bot,
  Ticket,
  Send,
  Check,
  CircleX,
  Hourglass,
  RefreshCw,
  Network,
  Clock3,
  LockKeyhole,
  Timer,
  Database,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  FileDown,
  CodeXml,
  RotateCcw,
} from 'lucide-react'
import type { Trace, TraceEvent, Lane } from '@clara/engine'
import { ms } from './lab'
import { useRef } from 'react'
import './timeline.css'

const lanes = [
  { id: 'agent', name: 'Agent', icon: Bot },
  { id: 'network', name: 'Network', icon: Network },
  { id: 'service', name: 'Service', icon: Database },
] as const

// Compress idle time between events so the 25ms deliveries stay selectable.
export function clockMap(trace: Trace) {
  const stops = Array.from(new Set([0, ...trace.events.map((e) => e.time)]))
  const positions = [0]
  for (let i = 1; i < stops.length; i++)
    positions.push(positions[i - 1] + Math.min(170, stops[i] - stops[i - 1] + 75))
  const width = positions.at(-1)!
  function interpolate(from: number[], to: number[], v: number) {
    if (v <= 0) return 0
    const i = from.findIndex((t) => t >= v)
    if (i < 1) return to.at(-1)!
    return to[i - 1] + ((to[i] - to[i - 1]) * (v - from[i - 1])) / (from[i] - from[i - 1])
  }
  return {
    stops,
    x: (t: number) => (interpolate(stops, positions, t) / width) * 100,
    time: (p: number) => interpolate(positions, stops, (width * p) / 100),
  }
}
type Props = {
  trace: Trace
  time: number
  playing: boolean
  ready: boolean
  toggle: () => void
  seek: (time: number) => void
  inspect: (event: TraceEvent) => void
  show: (panel: 'code' | 'export') => void
}
// Clip labels use brief verbs. The inspector and accessible names retain the
// complete event text, including simultaneous events on the same track.
const captions: Record<string, [string, string, typeof Bot]> = {
  request: ['Buy ticket', 'Buy', Ticket],
  send: ['Send order', 'Send', Send],
  response: ['Confirmation', 'Reply', Check],
  pending: ['Processing', 'Wait', Hourglass],
  commit: ['Ticket issued', 'Issue', Ticket],
  retry: ['Retry', 'Retry', RefreshCw],
  read: ['Check ledger', 'Read', Database],
  check: ['Check status', 'Read', Database],
  status: ['No result', 'Miss', CircleX],
  timeout: ['Timeout', 'Timeout', Timer],
  stop: ['Give up', 'Stop', CircleX],
  drop: ['Dropped', 'Drop', CircleX],
  discard: ['Late reply', 'Late', Timer],
  reconcile: ['Recover', 'Sync', RefreshCw],
  deduplicated: ['Deduplicated', 'Reuse', RefreshCw],
  rejected: ['Sold out', 'Full', CircleX],
}

function caption(event: TraceEvent, race: boolean, hidden: boolean): [string, string, typeof Bot] {
  if (hidden)
    return event.lane === 'service'
      ? ['Unknown state', 'Hidden', LockKeyhole]
      : ['Awaiting reply', 'Wait', Hourglass]
  if (race && event.kind === 'request')
    return [event.label.replace(' requests', ''), event.label.split(' ')[1], Bot]
  if (event.kind === 'send' && event.label.startsWith('Retry'))
    return ['Resend', 'Retry', RefreshCw]
  if (event.kind === 'receipt')
    return event.label.includes('declined') ? captions.rejected : ['Confirmed', 'OK', Check]
  return captions[event.kind] ?? [event.label, event.label, Bot]
}

const seconds = (time: number) => (time / 1000).toFixed(3)
export function Timeline({ trace, time, playing, ready, toggle, seek, inspect, show }: Props) {
  const clock = clockMap(trace)
  const chart = useRef<HTMLDivElement>(null)
  const cursor = clock.x(time)
  function move(x: number) {
    const box = chart.current!.getBoundingClientRect()
    seek(clock.time(((x - box.left) / box.width) * 100))
  }
  const prev = () => seek(clock.stops.filter((v) => v < time - 0.1).at(-1) ?? 0)
  const next = () => seek(clock.stops.find((v) => v > time + 0.1) ?? trace.duration)
  const visible: TraceEvent[] = ready
    ? trace.events.slice(0, trace.events.findIndex((e) => e.kind === 'timeout') + 1)
    : trace.events
  function clips(lane: Lane) {
    const groups = new Map<number, TraceEvent[]>()
    for (const event of visible) {
      if (event.lane !== lane) continue
      groups.set(event.time, [...(groups.get(event.time) ?? []), event])
    }
    const markers = [...groups].map(([t, group]) => {
      const x = clock.x(t)
      const event = group[0]
      const timeout = event.kind === 'timeout'
      // The last event on the time axis needs room for its caption to the left.
      const trailing = x > 80 || (ready && timeout)
      return { x, t, group, event, timeout, trailing }
    })
    return markers.map(({ x, t, group, event, timeout, trailing }, i) => {
      const hidden = ready && (lane === 'service' || event.kind === 'response')
      const [text, short, Icon] = caption(event, trace.config.scenario === 'race', hidden)
      const title = hidden ? text : group.map((e) => e.label).join(' · ')
      // Each clip is anchored to the actual event time. Adjacent, opposing
      // clips share the gap so even two neighboring events cannot overlap.
      const neighbor = markers[trailing ? i - 1 : i + 1]
      const edge = trailing ? 0 : ready ? cursor : 100
      const distance = Math.abs((neighbor?.x ?? edge) - x)
      const space = neighbor && trailing !== neighbor.trailing ? distance / 2 : distance
      const width = Math.min(hidden ? 31 : timeout ? 14 : 17, space)
      const color = timeout ? 'timeout' : lane
      return (
        <button
          key={t}
          className="tl-clip"
          data-track={color}
          data-hidden={hidden}
          data-future={time + 0.1 < t}
          data-accent={timeout || (hidden && lane === 'service')}
          data-trailing={trailing}
          style={{
            left: (trailing ? x - width : x) + '%',
            width: width + '%',
          }}
          onPointerDown={(ev) => ev.stopPropagation()}
          onClick={() => inspect(event)}
          title={ms(t) + ' · ' + title}
        >
          <span className="tl-film">
            <Icon />
            <span className="tl-full">{text}</span>
            <span className="tl-short">{short}</span>
            {group.length > 1 && <small>+{group.length - 1}</small>}
          </span>
          <span className="sr-only">
            {ms(t)} · {title}
          </span>
        </button>
      )
    })
  }

  // Label actual event times on the compressed ruler. Prioritize both
  // endpoints and the deadline, then fit additional marks between them.
  const ticks = [0, trace.duration]
  for (const t of [
    ...trace.events.filter((e) => e.kind === 'timeout').map((e) => e.time),
    ...clock.stops,
  ]) {
    if (ticks.every((mark) => Math.abs(clock.x(mark) - clock.x(t)) >= 17)) ticks.push(t)
  }
  ticks.sort((a, b) => a - b)
  return (
    <section className="timeline" aria-label="Execution timeline">
      <div className="tl-bar">
        <div className="tl-transport">
          <button title="Previous event" aria-label="Previous event" onClick={prev}>
            <SkipBack fill="currentColor" />
          </button>
          <button
            aria-label={playing ? 'Pause' : 'Play'}
            title={playing ? 'Pause' : 'Play'}
            className="tl-play"
            onClick={toggle}
          >
            {playing ? (
              <Pause fill="currentColor" />
            ) : time >= trace.duration && !ready ? (
              <RotateCcw />
            ) : (
              <Play fill="currentColor" />
            )}
          </button>
          <button title="Next event" aria-label="Next event" onClick={next}>
            <SkipForward fill="currentColor" />
          </button>
        </div>
        <div className="tl-time">
          <b>{seconds(time)}s</b>
          <i>/</i>
          <span>{seconds(trace.duration)}s</span>
        </div>
        <div className="spacer" />
        <button
          className="tl-code"
          aria-label="View code"
          title="View code"
          onClick={() => show('code')}
        >
          <CodeXml />
          <span>View code</span>
        </button>
        <button className="tl-export" onClick={() => show('export')}>
          <FileDown />
          Export test
        </button>
      </div>
      <div className="tl-editor">
        <div className="tl-names">
          <div className="tl-scale" title="Time between events is compressed">
            <Clock3 /> Time
          </div>
          {lanes.map((l) => (
            <div key={l.id} data-track={l.id}>
              <l.icon />
              {l.name}
            </div>
          ))}
        </div>
        <div
          className="tl-scrub"
          ref={chart}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            move(e.clientX)
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e.clientX)
          }}
        >
          <div className="tl-ruler" aria-hidden>
            {ticks.map((t) => (
              <span
                key={t}
                data-compact={Math.abs(clock.x(t) - 50) <= 17}
                style={{ left: clock.x(t) + '%' }}
              >
                {t}ms
              </span>
            ))}
          </div>
          {lanes.map((l) => (
            <div key={l.id} className="tl-lane">
              {clips(l.id)}
            </div>
          ))}
          {ready && <div aria-hidden className="tl-unresolved" style={{ left: cursor + '%' }} />}
          <div
            className="tl-needle"
            style={{ left: cursor + '%' }}
            role="slider"
            tabIndex={0}
            aria-label="Simulation time"
            aria-valuemin={0}
            aria-valuemax={trace.duration}
            aria-valuenow={Math.round(time)}
            aria-valuetext={ms(time)}
            onKeyDown={(e) => {
              if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
                e.preventDefault()
                if (e.key === 'Home') seek(0)
                else if (e.key === 'End') seek(trace.duration)
                else if (e.key === 'ArrowLeft') prev()
                else next()
              }
            }}
          >
            <span />
          </div>
        </div>
      </div>
    </section>
  )
}
