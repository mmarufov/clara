import { useEffect, useState } from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import {
  Check,
  CircleCheck,
  CircleX,
  Code2,
  Copy,
  Download,
  FileCode2,
  FileUp,
  GitFork,
  GitCompareArrows,
  Link2,
  LockKeyhole,
  NotebookText,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  SquareTerminal,
  Ticket,
  X,
} from 'lucide-react'
import { DecisionTable } from './decision-table'
import { type Decision, type Trace } from '@clara/engine'
import { TrialInspector, type LocalTrial } from './custom-trace'
import { download, examples, labels, ms } from './lab'
import './dialogs.css'

export type Panel = 'decisions' | 'code' | 'kit' | 'export' | 'help' | 'share' | 'local' | null

const headings = {
  decisions: ['Compare choices', GitCompareArrows],
  local: ['Local adapter trace', ScanLine],
  code: ['Inside the service', Code2],
  kit: ['Developer kit', SquareTerminal],
  export: ['Export a regression test', Download],
  help: ['How Clara works', NotebookText],
  share: ['Share experiment', Link2],
} as const

type Props = {
  trial: LocalTrial | null
  panel: Panel
  close: () => void
  trace: Trace
  shareHash: string
  undecided: boolean
  snippet: string
  replayDecision: (decision: Decision, safe: boolean) => void
  importTrace: (file: File) => void
}

function CopyButton({ text, link = false }: { text: string; link?: boolean }) {
  const [status, setStatus] = useState('')
  useEffect(() => {
    if (!status) return
    const timer = setTimeout(() => setStatus(''), 2000)
    return () => clearTimeout(timer)
  }, [status])
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setStatus('Copied')
    } catch {
      setStatus('Copy manually')
    }
  }
  return (
    <button className={link ? 'btn primary' : 'panel-copy'} onClick={copy} aria-live="polite">
      {status === 'Copied' ? <Check /> : <Copy />}
      {status || (link ? 'Copy link' : 'Copy')}
    </button>
  )
}

// Highlight only the fixed simulator excerpts, SDK examples and CLI commands.
const tokenPattern =
  /(\/\/.*|'[^']*'|"[^"]*"|\b(?:const|new|if|return|function|import|from|true|false|undefined|pnpm)\b|--[\w-]+|\b\d+\b|\w+(?=\())/g

function Source({ file, body }: { file: string; body: string }) {
  const terminal = file === 'Terminal'
  const Icon = terminal ? SquareTerminal : FileCode2
  return (
    <div className="panel-source">
      <div className="panel-file">
        <Icon /> {file}
        <CopyButton key={body} text={body} />
      </div>
      <pre tabIndex={0} aria-label={file}>
        <code>
          {body
            .trimEnd()
            .split('\n')
            .map((line, index) => (
              <span key={index} className="panel-line" data-number={terminal ? '$' : index + 1}>
                {line.split(tokenPattern).map((part, i) => {
                  if (i % 2 === 0) return part
                  const kind = part.startsWith('//')
                    ? 'comment'
                    : /^['"]/.test(part)
                      ? 'string'
                      : /^(?:true|false|undefined|\d)/.test(part)
                        ? 'number'
                        : /^(?:const|new|if|return|function|from|import|pnpm)$/.test(part)
                          ? 'keyword'
                          : 'call'
                  return (
                    <span key={i} data-token={kind}>
                      {part}
                    </span>
                  )
                })}
                {'\n'}
              </span>
            ))}
        </code>
      </pre>
    </div>
  )
}

const modes = {
  'Local agent': {
    body: 'Start with an email adapter in clara.config.ts. Run the check, then import the first failure below to inspect its timeline.',
    commands: 'pnpm clara init\npnpm clara check --out failure.json',
  },
  Fixture: {
    body: 'Run a scripted retry through the AI SDK for free. Import the recording below to compare both outcomes.',
    commands: 'pnpm agent fixture --out "$PWD/run.json"',
  },
  'Live model': {
    body: 'This trial uses paid inference. Set AI_GATEWAY_API_KEY and a tool-capable MODEL_ID in your shell. Only the ticket purchase is simulated.',
    commands: 'pnpm agent live --model "$MODEL_ID" --out "$PWD/live.json"',
  },
}
function DeveloperKit({ importTrace }: Pick<Props, 'importTrace'>) {
  const [mode, setMode] = useState<keyof typeof modes>('Local agent')
  const [dragging, setDragging] = useState(false)
  return (
    <>
      <p>
        Run <code>pnpm install</code> in the Clara repository, then choose how to generate your
        first recording.
      </p>
      <div className="panel-modes" role="group" aria-label="Run mode">
        {Object.keys(modes).map((option) => (
          <button
            key={option}
            aria-pressed={mode === option}
            onClick={() => setMode(option as keyof typeof modes)}
          >
            {option}
          </button>
        ))}
      </div>
      <p>{modes[mode].body}</p>
      <Source file="Terminal" body={modes[mode].commands} />
      <h3>Open a recording</h3>
      <label
        className="panel-upload"
        data-active={dragging}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          const file = e.dataTransfer.files[0]
          if (file) importTrace(file)
        }}
      >
        <FileUp />
        <strong>Import JSON</strong>
        <span>Drop a file or browse · 256 KB max</span>
        <input
          aria-label="Import JSON"
          type="file"
          accept=".json,application/json"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) importTrace(file)
            e.target.value = ''
          }}
        />
      </label>
      <p className="panel-caption">
        <LockKeyhole />
        Files stay on your device. Clara verifies booking traces locally. Custom adapters require
        CLI verification. Model attribution is unsigned.
      </p>
    </>
  )
}

function Guide() {
  return (
    <>
      <p>One ticket costs $120. The goal is to buy exactly one. All transactions are simulated.</p>
      <ol className="panel-guide">
        <li>
          <GitFork />
          <div>
            <h3>Choose a response</h3>
            <p>
              A timeout can mean the purchase went through or the request never arrived. Retrying
              could cost $240. Giving up could leave you with no ticket.
            </p>
          </div>
        </li>
        <li>
          <RotateCcw />
          <div>
            <h3>Rewind the purchase</h3>
            <p>
              Open either history. Drag the playhead or use the arrow keys to step through events.
              Compare the agent's replies with the tickets the service actually issued.
            </p>
          </div>
        </li>
        <li>
          <ShieldCheck />
          <div>
            <h3>Try a fix</h3>
            <p>
              Reuse one purchase ID across retries. In the last-seat race, check and reserve
              inventory in one operation. Run <strong>Find a failure</strong> to try different
              timings.
            </p>
          </div>
        </li>
      </ol>
      <p className="panel-caption">
        <ScanLine />A passing result covers the schedules tested. The timeline compresses idle time.
      </p>
    </>
  )
}

export function Panels({
  trial,
  panel,
  close,
  trace,
  shareHash,
  undecided,
  snippet,
  importTrace,
  replayDecision,
}: Props) {
  if (!panel) return null
  const [title, Icon] = headings[panel]
  const url = location.origin + location.pathname + shareHash
  const { scenario, decision, safe, delay } = trace.config
  const experiment = examples[scenario]
  const filename = 'clara-' + scenario
  const Verdict = trace.passed ? CircleCheck : CircleX
  const spec =
    "import { testScenario } from '@clara/sdk/vitest'\n\n" +
    "testScenario('Exactly one ticket', " +
    JSON.stringify(trace.config, null, 2) +
    ", '" +
    trace.world +
    "')\n"
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) close()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="panel-shade" />
        <Dialog.Content className="panel" data-panel={panel} aria-describedby={undefined}>
          <header className="panel-top">
            <span className="panel-mark">
              <Icon />
            </span>
            <Dialog.Title>{title}</Dialog.Title>
            <Dialog.Close className="icon" aria-label="Close">
              <X />
            </Dialog.Close>
          </header>
          <div key={panel} className="panel-body">
            {panel === 'decisions' && (
              <DecisionTable config={trace.config} replay={replayDecision} />
            )}
            {panel === 'local' && trial && <TrialInspector trial={trial} />}
            {panel === 'kit' && <DeveloperKit importTrace={importTrace} />}
            {panel === 'help' && <Guide />}
            {panel === 'share' && (
              <>
                <p>
                  {['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
                    ? 'This local link restores the settings and replay position on a device running Clara at the same address.'
                    : 'Anyone with the link can open this experiment with the same settings and replay position.'}
                </p>
                <div className="panel-preview">
                  <Ticket />
                  <div>
                    <strong>{experiment.title}</strong>
                    <span>
                      {experiment.delay} · {ms(delay)} · {experiment.fix} {safe ? 'on' : 'off'}
                    </span>
                  </div>
                </div>
                <div className="panel-link">
                  <input
                    aria-label="Experiment link"
                    readOnly
                    value={url}
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <CopyButton text={url} link />
                </div>
                <p className="panel-caption">
                  <LockKeyhole />
                  The link excludes imported files and model details.
                </p>
              </>
            )}
            {panel === 'code' && (
              <>
                <p>
                  {experiment.hint} The current run uses <code>safe = {String(safe)}</code>.
                </p>
                <Source file="packages/engine/index.ts" body={snippet} />
                <h3>
                  {experiment.fix} {safe ? 'enabled' : 'disabled'}
                </h3>
                <p>
                  {scenario === 'race'
                    ? 'Two agents can both see one available seat. Checking inventory again at the instant of reservation prevents a second sale.'
                    : 'Reusing the original purchase ID lets the service return the existing ticket. If the agent stops, a recovery worker can finish the same purchase.'}
                </p>
              </>
            )}
            {panel === 'export' && (
              <>
                <div className="panel-verdict" data-pass={trace.passed}>
                  <Verdict /> This test {trace.passed ? 'passes' : 'fails'}
                  <span>{trace.bookings.length} issued · 1 expected</span>
                </div>
                <p>
                  {experiment.title} · {trace.world === 'twin' ? 'Alternate' : 'Primary'} history
                  {scenario !== 'race' &&
                    (undecided ? ' · Default choice · ' : ' · ') + labels[decision]}
                </p>
                <Source file={filename + '.test.ts'} body={spec} />
                <p>
                  Save the test in <code>packages/sdk/test/</code> and run{' '}
                  <code>pnpm --filter @clara/sdk test</code>. Replay the JSON with{' '}
                  <code>pnpm clara replay {filename}.json</code>.
                </p>
                <div className="panel-actions">
                  <button
                    className="btn primary"
                    onClick={() => download(filename + '.test.ts', spec)}
                  >
                    <Download /> Vitest file
                  </button>
                  <button
                    className="btn"
                    onClick={() => download(filename + '.json', JSON.stringify(trace, null, 2))}
                  >
                    <Download /> Trace JSON
                  </button>
                </div>
              </>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
