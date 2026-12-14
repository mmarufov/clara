'use client'
import { memo, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import * as Menu from '@radix-ui/react-dropdown-menu'
import { motion, MotionConfig } from 'motion/react'
import {
  BookOpen,
  GitCompareArrows,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  CircleX,
  TicketX,
  Clock4,
  CodeXml,
  FlaskConical,
  Maximize,
  Minimize,
  Moon,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  SlidersHorizontal,
  SquareMousePointer,
  Sun,
  X,
  Zap,
} from 'lucide-react'
import {
  type Config,
  type Decision,
  type Scenario,
  type Trace,
  type SearchResult,
  type TraceEvent,
  simulate,
  twin,
  replay,
  TIMEOUT,
} from '@clara/engine'
import { parseTrial, type LocalTrial } from './custom-trace'
import { Timeline, clockMap } from './timeline'
import { Ticket } from './ticket'
import {
  historyLabel,
  decisions,
  totalPrice,
  defaults,
  scenarios,
  examples,
  encode,
  decode,
  explain,
  labels,
  type View,
} from './lab'
import { Controls, Inspector } from './sidebar'
import { Panels, type Panel } from './panels'

function Logo() {
  return (
    <div className="brand">
      <svg width="33" height="33" viewBox="0 0 36 36" fill="#ff6b37" aria-hidden>
        {Array.from({ length: 13 }, (_, i) => (
          <rect
            key={i}
            x="16.45"
            y="1"
            width="3.1"
            height="11"
            rx=".7"
            transform={'rotate(' + (i * 22.5 + 135) + ' 18 18)'}
          />
        ))}
      </svg>
      Clara
    </div>
  )
}
const Tickets = memo(function Tickets({
  amount,
  decorative,
}: {
  amount: number
  decorative?: boolean
}) {
  return (
    <div
      className={'tickets count' + amount}
      aria-hidden={decorative}
      onPointerMove={(e) => {
        if (
          e.pointerType !== 'mouse' ||
          !e.currentTarget.parentElement?.classList.contains('preview')
        )
          return
        const box = e.currentTarget.getBoundingClientRect()
        e.currentTarget.style.setProperty(
          '--pitch',
          (0.5 - (e.clientY - box.top) / box.height) * 9 + 'deg',
        )
        e.currentTarget.style.setProperty(
          '--yaw',
          ((e.clientX - box.left) / box.width - 0.5) * 11 + 'deg',
        )
      }}
      onPointerLeave={(e) => {
        e.currentTarget.style.removeProperty('--pitch')
        e.currentTarget.style.removeProperty('--yaw')
      }}
    >
      {amount > 1 && (
        <motion.div
          className="copy"
          initial={{ opacity: 0, x: -40 }}
          animate={{ opacity: 1, x: 0 }}
        >
          <Ticket serial={1002} />
        </motion.div>
      )}
      {amount === 0 ? (
        <div className="empty-ticket">
          <TicketX />
          No ticket
        </div>
      ) : (
        <div className="original">
          <Ticket serial={1001} />
        </div>
      )}
    </div>
  )
})
function Result({ trace, inspect }: { trace: Trace; inspect: () => void }) {
  const count = trace.bookings.length
  return (
    <button className="branch" onClick={inspect} title="Inspect this history">
      <span className="world">
        {historyLabel(trace)} <ChevronRight />
      </span>
      <Tickets amount={count} decorative />
      <span className={trace.passed ? 'verdict ok' : 'verdict bad'}>
        {trace.passed ? <CircleCheck /> : <CircleX />}
        <span>
          {count} {count === 1 ? 'ticket' : 'tickets'}
        </span>
        <b>{totalPrice(count)}</b>
      </span>
      <span className="sr-only">{trace.passed ? 'Passed' : 'Failed'}. Inspect this history</span>
    </button>
  )
}
export default function Playground({ purchase, race }: { purchase: string; race: string }) {
  const [config, configure] = useState(defaults)
  const [view, setView] = useState<View>('ready')
  const [tab, setTab] = useState<'controls' | 'inspector'>('controls')
  const [panel, setPanel] = useState<Panel>(null)
  const [dark, setDark] = useState(true)
  const [wide, expand] = useState(false)
  const [trial, setTrial] = useState<LocalTrial | null>(null)
  const [record, setRecord] = useState('')
  const [message, say] = useState('')
  const [result, setResult] = useState<SearchResult | null>(null)
  const [searching, busy] = useState(false)
  const worker = useRef<Worker | null>(null)
  const [selected, select] = useState(-1)
  const [playing, play] = useState(false)
  const [time, tick] = useState(TIMEOUT)
  const index = scenarios.indexOf(config.scenario)
  const demo = examples[config.scenario]
  const isRace = config.scenario === 'race'
  const timed = !isRace && config.delay >= TIMEOUT
  const main = useMemo(() => simulate(config), [config])
  const other = useMemo(() => twin(config), [config])
  const trace = view === 'twin' ? other : main
  const clock = useMemo(() => clockMap(trace), [trace])
  const ready = view === 'ready' && !playing
  const done = !ready && !playing && time >= trace.duration
  const compare = view === 'compare' && done && (timed || isRace)
  const failed = compare ? !main.passed || !other.passed : !trace.passed
  const current =
    selected >= 0 ? trace.events[selected] : trace.events.filter((e) => e.time <= time).at(-1)
  const caption = explain({ trace, current, ready, done, compare, failed, timed, playing })
  function openPanel(target: Panel) {
    play(false)
    setPanel(target)
  }
  function stopSearch() {
    worker.current?.terminate()
    worker.current = null
    busy(false)
    setResult(null)
  }
  function load(c: Config, v: View = 'ready', note = '') {
    stopSearch()
    select(-1)
    configure(c)
    setView(v)
    setRecord(note)
    play(false)
    setTab('controls')
    tick(
      v === 'ready'
        ? c.scenario !== 'race' && c.delay >= TIMEOUT
          ? TIMEOUT
          : 0
        : (v === 'twin' ? twin(c) : simulate(c)).duration,
    )
  }
  function change(s: Scenario) {
    load({ ...defaults, scenario: s, decision: s === 'late' ? 'check' : 'retry' })
  }
  function update(changes: Partial<Config>) {
    const c = { ...config, ...changes }
    load(
      c,
      ready
        ? 'ready'
        : view === 'ready' || (c.scenario !== 'race' && c.delay < TIMEOUT)
          ? 'primary'
          : view,
    )
  }
  function run(decision: Decision, safe = config.safe) {
    const c = { ...config, decision, safe }
    load(c, timed || isRace ? 'compare' : 'primary')
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      tick(timed ? TIMEOUT : 0)
      play(true)
    }
  }
  function seek(t: number) {
    if (view === 'ready') setView('primary')
    play(false)
    tick(Math.min(trace.duration, Math.max(0, t)))
    select(-1)
  }
  function toggle() {
    if (playing) {
      play(false)
      return
    }
    if (ready) {
      run(config.decision)
      return
    }
    select(-1)
    if (time >= trace.duration) tick(0)
    play(true)
  }
  function revealOnPhone(section: 'aside' | '.stage') {
    if (!matchMedia('(max-width: 860px)').matches) return
    requestAnimationFrame(() =>
      document.querySelector('.lab ' + section)?.scrollIntoView({
        block: 'nearest',
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      }),
    )
  }
  function focusHistory(target: Exclude<View, 'ready'>) {
    expand(false)
    setView(target)
    play(false)
    tick((target === 'twin' ? other : main).duration)
    select(-1)
    setTab('inspector')
    revealOnPhone(target === 'compare' ? '.stage' : 'aside')
  }
  function inspect(e: TraceEvent) {
    expand(false)
    seek(e.time)
    setTab('inspector')
    select(trace.events.indexOf(e))
  }
  function find() {
    stopSearch()
    busy(true)
    const w = (worker.current = new Worker(new URL('./search.worker.ts', import.meta.url), {
      type: 'module',
    }))
    w.onmessage = ({ data }) => {
      setResult(data)
      busy(false)
      w.terminate()
    }
    w.onerror = () => {
      say('Search failed. Please reload and try again.')
      busy(false)
      w.terminate()
    }
    w.postMessage(config)
  }
  async function importTrace(file: File) {
    try {
      if (file.size > 262144) throw Error('File too large')
      const input = JSON.parse(await file.text())
      if (input?.kind === 'clara.check') {
        setTrial(parseTrial(input))
        setPanel('local')
        return
      }
      if (input?.format === 'clara-agent-v1') {
        const data = (await import('@clara/agent/replay')).replayRecording(input)
        load(
          data.config,
          'compare',
          data.source === 'fixture' ? 'Recorded fixture' : 'Recorded model · ' + data.model,
        )
      } else {
        const trace = replay(input)
        load(trace.config, trace.world, 'Imported trace')
      }
      setPanel(null)
      say('Recording verified against the simulator')
    } catch {
      say('Invalid or incompatible Clara recording')
    }
  }
  useEffect(() => {
    setDark(document.documentElement.dataset.theme === 'dark')
    function restore() {
      if (!location.hash) return
      try {
        const { config, view, cursor } = decode(location.hash)
        load(config, view)
        if (cursor !== undefined && view !== 'ready')
          tick(Math.min(cursor, (view === 'twin' ? twin(config) : simulate(config)).duration))
      } catch {
        say('Invalid experiment link')
      }
    }
    restore()
    window.addEventListener('hashchange', restore)
    return () => {
      worker.current?.terminate()
      window.removeEventListener('hashchange', restore)
    }
  }, [])
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => say(''), 3500)
    return () => clearTimeout(timer)
  }, [message])
  useEffect(() => {
    if (!playing) return
    const initial = clock.x(time)
    const start = performance.now()
    let frame = 0
    const advance = (now: number) => {
      const x = Math.min(100, initial + (now - start) / 34)
      tick(x === 100 ? trace.duration : clock.time(x))
      if (x >= 100) play(false)
      else frame = requestAnimationFrame(advance)
    }
    frame = requestAnimationFrame(advance)
    return () => cancelAnimationFrame(frame)
  }, [playing, clock])
  const shortcuts = useEffectEvent((e: KeyboardEvent) => {
    if (panel || e.defaultPrevented || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey || e.repeat)
      return
    if (e.key === 'Escape') expand(false)
    if (
      e.target instanceof Element &&
      e.target.closest('input,textarea,select,[contenteditable=true],[role=menu], [role=dialog]')
    )
      return
    if (ready && timed && ['1', '2', '3'].includes(e.key)) {
      run(decisions[Number(e.key) - 1])
    }
    if (e.code === 'Space' && e.target === document.body) {
      e.preventDefault()
      toggle()
    }
  })
  useEffect(() => {
    window.addEventListener('keydown', shortcuts)
    return () => window.removeEventListener('keydown', shortcuts)
  }, [])
  function switchTheme() {
    const theme = dark ? 'light' : 'dark'
    document.documentElement.dataset.theme = theme
    setDark(!dark)
    try {
      localStorage.setItem('clara-theme', theme)
    } catch {}
  }
  return (
    <MotionConfig reducedMotion="user">
      <header className="top" inert={wide}>
        <div className="width nav">
          <Logo />
          <div className="divider" />
          <button
            className="nav-item selected"
            aria-current="page"
            onClick={() => change(config.scenario)}
          >
            <FlaskConical />
            Playground
          </button>
          <button className="nav-item" onClick={() => openPanel('kit')}>
            <CodeXml />
            Developer kit
          </button>
          <div className="spacer" />
          <button
            className="nav-item help"
            aria-label="How it works"
            onClick={() => openPanel('help')}
          >
            <CircleHelp />
            <span>How it works</span>
          </button>
          <button className="icon theme" aria-label="Toggle theme" onClick={switchTheme}>
            {dark ? <Sun /> : <Moon />}
          </button>
          <button className="btn share" onClick={() => openPanel('share')}>
            <Share2 />
            Share
          </button>
        </div>
      </header>
      <main className="width">
        <div className="intro" inert={wide}>
          <div>
            <Menu.Root>
              <h1>
                <Menu.Trigger className="title-button">
                  {demo.title}
                  <ChevronDown />
                </Menu.Trigger>
              </h1>
              <Menu.Portal>
                <Menu.Content className="menu" align="start" sideOffset={7}>
                  {scenarios.map((s, i) => (
                    <Menu.Item key={s} onSelect={() => change(s)}>
                      <span>0{i + 1}</span>
                      <span>{examples[s].title}</span>
                      {config.scenario === s && <Check />}
                    </Menu.Item>
                  ))}
                </Menu.Content>
              </Menu.Portal>
            </Menu.Root>
            <p>
              {!timed && !isRace
                ? 'An agent buys a ticket and gets confirmation before the timeout.'
                : demo.description}
            </p>
          </div>
          <div className="pager">
            <button
              className="icon"
              aria-label="Previous experiment"
              onClick={() => change(scenarios[(index + 2) % 3])}
            >
              <ChevronLeft />
            </button>
            <span className="pages">
              <span>Scenario </span>
              <b>0{index + 1}</b> <em>/</em> 0{scenarios.length}
            </span>
            <button
              className="icon"
              aria-label="Next experiment"
              onClick={() => change(scenarios[(index + 1) % 3])}
            >
              <ChevronRight />
            </button>
          </div>
        </div>
        <div className={'lab' + (wide ? ' wide' : '')}>
          <section className="stage" aria-label="Experiment">
            <div className="stage-top">
              <span
                className={
                  'badge ' +
                  (done ? (failed ? 'error' : 'success') : ready && timed ? 'waiting' : '')
                }
              >
                {done ? (
                  failed ? (
                    <CircleX />
                  ) : (
                    <CircleCheck />
                  )
                ) : ready && timed ? (
                  <Clock4 />
                ) : (
                  <i />
                )}
                <span>{record || caption.badge}</span>
              </span>
              <div className="spacer" />
              {done && timed && (
                <button
                  className="btn compare-choices"
                  onClick={() => setPanel('decisions')}
                  aria-label="Compare choices"
                >
                  <GitCompareArrows />
                  <span>
                    Compare<span className="suffix"> choices</span>
                  </span>
                </button>
              )}
              <button
                className="icon"
                title="Reset experiment"
                aria-label="Reset experiment"
                onClick={() => change(config.scenario)}
              >
                <RotateCcw />
              </button>
              <button
                className="icon"
                aria-label={wide ? 'Exit expanded view' : 'Expand experiment'}
                onClick={() => expand(!wide)}
              >
                {wide ? <Minimize /> : <Maximize />}
              </button>
            </div>
            <div className={ready ? 'art preview' : 'art'}>
              {compare ? (
                <motion.div
                  className="branches"
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.26 }}
                >
                  {[main, other].map((t) => (
                    <Result key={t.world} trace={t} inspect={() => focusHistory(t.world)} />
                  ))}
                </motion.div>
              ) : (
                <Tickets amount={ready ? 1 : trace.bookings.filter((b) => b.time <= time).length} />
              )}
            </div>
            <div className="question" aria-live="polite">
              <h2>{caption.title}</h2>
              <p>{caption.body}</p>
              <div className="choices">
                {ready && timed ? (
                  decisions.map((d, i) => {
                    const Icon = [RefreshCw, Search, X][i]
                    return (
                      <button
                        key={d}
                        className={'btn ' + (config.decision === d ? 'primary' : '')}
                        aria-keyshortcuts={String(i + 1)}
                        onClick={() => run(d)}
                      >
                        <Icon />
                        {labels[d]}
                        <kbd aria-hidden>{i + 1}</kbd>
                      </button>
                    )
                  })
                ) : ready ? (
                  <button className="btn primary" onClick={() => run(config.decision)}>
                    <Play />
                    {isRace ? 'Start race' : 'Run experiment'}
                  </button>
                ) : done ? (
                  <>
                    <button className="btn" onClick={() => load(config)}>
                      <RotateCcw />
                      Try again
                    </button>
                    {failed && !config.safe ? (
                      <button
                        className="btn primary"
                        onClick={() => {
                          load({ ...config, safe: true }, timed || isRace ? 'compare' : 'primary')
                          if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
                            tick(0)
                            play(true)
                          }
                        }}
                      >
                        <Zap />
                        Apply fix
                      </button>
                    ) : (
                      <button
                        className="btn primary"
                        aria-label="Continue to next experiment"
                        onClick={() => change(scenarios[(index + 1) % 3])}
                      >
                        Next experiment
                        <ChevronRight />
                      </button>
                    )}
                  </>
                ) : (
                  <button className="btn" onClick={toggle}>
                    {playing ? 'Pause' : 'Resume'}
                  </button>
                )}
              </div>
            </div>
          </section>
          <aside>
            <div className="tabbar">
              <button
                aria-pressed={tab === 'controls'}
                className={tab === 'controls' ? 'active' : ''}
                onClick={() => setTab('controls')}
              >
                <SlidersHorizontal />
                Controls
              </button>
              <button
                aria-pressed={tab === 'inspector'}
                className={tab === 'inspector' ? 'active' : ''}
                onClick={() => setTab('inspector')}
              >
                <SquareMousePointer />
                Inspector
              </button>
            </div>
            {tab === 'controls' ? (
              <Controls
                config={config}
                result={result}
                update={update}
                find={find}
                stopSearch={stopSearch}
                searching={searching}
                openExample={({ example, exampleWorld }) => {
                  if (example && exampleWorld) {
                    load(example, exampleWorld)
                    revealOnPhone('.stage')
                  }
                }}
              />
            ) : (
              <Inspector
                trace={trace}
                current={current}
                ready={ready && timed}
                time={time}
                canCompare={(timed || isRace) && !compare}
                inspect={inspect}
                onView={focusHistory}
              />
            )}
          </aside>
          <Timeline
            trace={trace}
            time={time}
            playing={playing}
            ready={ready && timed}
            toggle={toggle}
            seek={seek}
            inspect={(event) => {
              inspect(event)
              revealOnPhone('aside')
            }}
            show={openPanel}
          />
        </div>
        <footer inert={wide}>
          <span>
            <span className="blink" /> {record || 'Local simulation'}
            {!ready && !isRace && timed && ' · ' + labels[config.decision]}
          </span>
          <button onClick={() => openPanel('kit')}>
            <BookOpen />
            Run your own agent
            <ChevronRight />
          </button>
        </footer>
      </main>
      <Panels
        panel={panel}
        trial={trial}
        close={() => {
          setPanel(null)
          setTrial(null)
        }}
        trace={compare && main.passed && !other.passed ? other : trace}
        undecided={ready && timed}
        shareHash={encode(config, view, ready || done ? undefined : time)}
        snippet={isRace ? race : purchase}
        replayDecision={(decision, safe) => {
          setPanel(null)
          run(decision, safe)
        }}
        importTrace={importTrace}
      />
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </MotionConfig>
  )
}
