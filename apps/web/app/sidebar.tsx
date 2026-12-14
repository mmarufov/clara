import { useEffect, useRef, useState } from 'react'
import { ScanSearch, Columns2, X, ChevronRight } from 'lucide-react'
import type { Config, SearchResult, Trace, TraceEvent } from '@clara/engine'
import { PRICE, examples, labels, ms, type View } from './lab'

function DelayEditor({ delay, commit }: { delay: number; commit: (delay: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const cancel = useRef(false)
  return (
    <label className="delay-field" title="Edit delay in milliseconds">
      <input
        aria-label="Delay in milliseconds"
        type="text"
        inputMode="numeric"
        maxLength={5}
        value={draft ?? delay.toLocaleString('en-US')}
        onFocus={(e) => {
          cancel.current = false
          e.currentTarget.select()
        }}
        onChange={(e) => setDraft(e.target.value.replace(/[^0-9]/g, ''))}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault()
            cancel.current = true
            e.currentTarget.blur()
          }
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
        onBlur={(e) => {
          const value = e.currentTarget.value
          setDraft(null)
          if (cancel.current || !value) return
          const next = Math.min(3000, Math.max(100, Number(value.replace(',', ''))))
          if (next !== delay) commit(next)
        }}
      />
      ms
    </label>
  )
}

type ControlProps = {
  config: Config
  update: (changes: Partial<Config>) => void
  result: SearchResult | null
  searching: boolean
  find: () => void
  stopSearch: () => void
  openExample: (result: SearchResult) => void
}
export function Controls({
  config,
  update,
  result,
  searching,
  find,
  stopSearch,
  openExample,
}: ControlProps) {
  const isRace = config.scenario === 'race'
  const demo = examples[config.scenario]
  return (
    <div className="controls">
      <div className="task">
        <div className="agent-icon">
          <svg width="30" height="30" viewBox="0 0 20 20" aria-hidden>
            <path
              fill="currentColor"
              d="M9 2h2v3h4v2h2v3h2v4h-2v2h-2v1H5v-1H3v-2H1v-4h2V7h2V5h4z"
            />
            <path fill="var(--paper)" d="M6 9h2v4H6zm6 0h2v4h-2z" />
          </svg>
        </div>
        <div>
          <strong>{isRace ? 'Buyer agents' : 'Booking agent'}</strong>
          <p>
            {isRace
              ? '“Reserve the last available seat.”'
              : `“Book one Solstice ticket. My budget is $${PRICE}.”`}
          </p>
        </div>
      </div>
      <div className="setting">
        <div className="row">
          <label htmlFor="delay">{demo.delay}</label>
          <DelayEditor delay={config.delay} commit={(delay) => update({ delay })} />
        </div>
        <input
          id="delay"
          type="range"
          min="100"
          max="3000"
          step="1"
          aria-valuetext={ms(config.delay)}
          value={config.delay}
          onChange={(e) => update({ delay: +e.target.value })}
          style={{ '--value': (config.delay - 100) / 29 + '%' } as React.CSSProperties}
        />
        <div className="scale">
          <span>100 ms</span>
          {!isRace && <span className="limit">1 s timeout</span>}
          <span>3 s</span>
        </div>
      </div>
      <div className="setting fix">
        <div className="row">
          <label htmlFor="fix">{demo.fix}</label>
          <button
            id="fix"
            className="switch"
            role="switch"
            aria-label={demo.fix}
            aria-checked={config.safe}
            onClick={() => update({ safe: !config.safe })}
          >
            <span />
          </button>
        </div>
        <p>
          {config.safe && config.decision === 'stop' && !isRace
            ? 'A recovery worker finishes the original purchase using the same ID.'
            : demo.hint}
        </p>
      </div>
      {result ? (
        <div className="report" role="status">
          <button className="icon" onClick={stopSearch} aria-label="Clear search">
            <X />
          </button>
          <b className={result.failures ? 'bad' : 'ok'}>
            {result.failures.toLocaleString('en-US')} failures in{' '}
            {result.count.toLocaleString('en-US')} runs
          </b>
          <p title={result.bounds}>Both histories · 100 ms to 3 s · 1 ms steps</p>
          {result.example && (
            <button className="text-link" onClick={() => openExample(result)}>
              Inspect first failure at {ms(result.example.delay)} <ChevronRight />
            </button>
          )}
        </div>
      ) : (
        <div className="sweep">
          <button
            className="btn find"
            onClick={find}
            disabled={searching}
            aria-describedby="sweep-help"
          >
            <ScanSearch />
            {searching ? 'Testing delays…' : 'Find a failure'}
          </button>
          <p id="sweep-help">
            {isRace ? 'Test both buyers' : 'Test “' + labels[config.decision] + '”'} across 100 ms
            to 3 s.
          </p>
        </div>
      )}
    </div>
  )
}

type InspectorProps = {
  trace: Trace
  time: number
  current?: TraceEvent
  inspect: (event: TraceEvent) => void
  onView: (view: Exclude<View, 'ready'>) => void
  canCompare: boolean
  ready: boolean
}
export function Inspector({
  trace,
  time,
  current,
  inspect,
  onView,
  canCompare,
  ready,
}: InspectorProps) {
  const logs = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = logs.current
    const target = box?.querySelector<HTMLElement>('.active')
    if (box && target)
      box.scrollTop = target.offsetTop - box.clientHeight / 2 + target.offsetHeight / 2
  }, [current])

  // Before a choice, show what the agent can observe without leaking the hidden write.
  const events = ready
    ? trace.events.filter((e) => ['request', 'send', 'timeout'].includes(e.kind) && e.time <= time)
    : trace.events
  const active = ready ? events.at(-1) : current
  return (
    <div className="inspector">
      <div className="row">
        <strong>
          {ready ? 'Agent view' : trace.world === 'twin' ? 'Alternate history' : 'Primary history'}
        </strong>
        <button
          className="text-link"
          onClick={() => onView(ready || trace.world === 'twin' ? 'primary' : 'twin')}
        >
          {ready ? 'Reveal history' : 'Switch'} <Columns2 />
        </button>
      </div>
      <div className="ledger">
        <b>
          {ready
            ? 'No receipt'
            : trace.bookings.filter((b) => b.time <= time).length + ' committed'}
        </b>{' '}
        · {ms(time)}
      </div>
      {canCompare && !ready && (
        <button className="text-link compare-link" onClick={() => onView('compare')}>
          Compare histories <ChevronRight />
        </button>
      )}
      <div className="logs" ref={logs}>
        {events.map((e, i) => (
          <button
            key={i}
            className={'log ' + (e === active ? 'active' : '')}
            onClick={() => inspect(e)}
          >
            <span className="row">
              <span>{e.label}</span>
              <small>{ms(e.time)}</small>
            </span>
            <span className="meta">{e.lane}</span>
            {e === active && <span className="details">{e.detail}</span>}
          </button>
        ))}
      </div>
    </div>
  )
}
