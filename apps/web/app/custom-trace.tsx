import { CircleCheck, CircleX } from 'lucide-react'
import type { Event, Trial } from '@clara/sdk'
import { ms } from './lab'

export type LocalTrial = Trial<unknown>

const faults: Record<LocalTrial['fault'], string> = {
  none: 'No fault',
  'before-commit': 'Request lost',
  'lost-response': 'Response lost',
  'late-commit': 'Late commit',
  'stale-read': 'Stale read',
  'duplicate-delivery': 'Duplicate delivery',
}
const labels: Record<Event['kind'], string> = {
  request: 'Write requested',
  'status-request': 'Status requested',
  commit: 'Service commit',
  status: 'Status returned',
  response: 'Response received',
  timeout: 'Request timed out',
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
}

function json(value: unknown, depth = 0): boolean {
  if (depth > 40) return false
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true
  if (Array.isArray(value)) return value.every((entry) => json(entry, depth + 1))
  if (object(value)) return Object.values(value).every((entry) => json(entry, depth + 1))
  return Number.isFinite(value)
}

// Shape validation only. A browser cannot run the trusted local service adapter.
export function parseTrial(input: unknown): LocalTrial {
  if (
    !object(input) ||
    input.kind !== 'clara.check' ||
    input.version !== 1 ||
    typeof input.name !== 'string' ||
    typeof input.fault !== 'string' ||
    !Object.hasOwn(faults, input.fault) ||
    !Object.hasOwn(input, 'ledger') ||
    !Array.isArray(input.events) ||
    !Array.isArray(input.violations) ||
    !input.violations.every((item) => typeof item === 'string') ||
    input.passed !== (input.violations.length === 0) ||
    !json(input)
  ) {
    throw Error('Invalid Clara trial')
  }
  let previous = 0
  for (const event of input.events) {
    if (
      !object(event) ||
      typeof event.time !== 'number' ||
      !Number.isSafeInteger(event.time) ||
      event.time < previous ||
      typeof event.kind !== 'string' ||
      !Object.hasOwn(labels, event.kind) ||
      Object.hasOwn(event, 'input') !==
        (event.kind === 'request' || event.kind === 'status-request') ||
      Object.hasOwn(event, 'value') !==
        (event.kind === 'commit' || event.kind === 'status' || event.kind === 'response')
    ) {
      throw Error('Invalid Clara trial event')
    }
    previous = event.time
  }
  return input as unknown as LocalTrial
}

export function TrialInspector({ trial }: { trial: LocalTrial }) {
  const Icon = trial.passed ? CircleCheck : CircleX
  return (
    <section className="[overflow-wrap:anywhere]">
      <h3>{trial.name || 'Local check'}</h3>
      <div className="row mt-2 flex-wrap text-xs">
        <span className="badge">{faults[trial.fault]}</span>
        <span
          className="flex items-center gap-1.5 font-medium"
          style={{ color: trial.passed ? 'var(--good)' : 'var(--bad)' }}
        >
          <Icon aria-hidden />
          Reported {trial.passed ? 'pass' : 'failure'}
        </span>
      </div>
      {trial.violations.length > 0 && (
        <ul className="mt-2 max-h-24 overflow-auto text-[13px] text-(--bad)">
          {trial.violations.map((reason, index) => (
            <li key={index}>{reason}</li>
          ))}
        </ul>
      )}
      <h3>
        Events <span className="text-xs font-normal text-(--muted)">· {trial.events.length}</span>
      </h3>
      <ol
        className="mt-2 max-h-[26dvh] overflow-auto rounded-lg border border-(--line) text-[13px]"
        aria-label="Recorded events"
      >
        {trial.events.map((event, index) => {
          const row = (
            <span
              className={`inline-flex w-[calc(100%-22px)] justify-between gap-2 align-middle ${event.kind === 'timeout' ? 'ml-4' : ''}`}
            >
              <span>{labels[event.kind]}</span>
              <code className="text-xs text-(--muted)">{ms(event.time)}</code>
            </span>
          )
          return (
            <li key={index} className="border-b border-(--minor) last:border-b-0">
              {event.kind === 'timeout' ? (
                <div className="px-3 py-2 text-(--bad)">{row}</div>
              ) : (
                <details>
                  <summary className="cursor-pointer px-3 py-2 marker:text-(--muted) hover:bg-(--wash)">
                    {row}
                  </summary>
                  <code className="block bg-(--wash) p-3 text-xs whitespace-pre-wrap">
                    {JSON.stringify('input' in event ? event.input : event.value, null, 2)}
                  </code>
                </details>
              )}
            </li>
          )
        })}
        {!trial.events.length && <li className="p-3 text-(--muted)">No events recorded</li>}
      </ol>
      <h3>Final ledger</h3>
      <pre tabIndex={0} className="mt-2 max-h-[21dvh] whitespace-pre-wrap">
        {JSON.stringify(trial.ledger, null, 2)}
      </pre>
      <p>
        Read-only preview. Only the CLI can verify this result. Reproduce it with the original local
        adapter and your saved file.
      </p>
      <pre>pnpm clara replay failure.json</pre>
    </section>
  )
}
