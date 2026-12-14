import { useState } from 'react'
import { Check, CircleCheck, CircleX, Play } from 'lucide-react'
import { simulate, twin, type Config, type Decision, type Trace } from '@clara/engine'
import { decisions, examples, labels, ms, totalPrice, historyLabel } from './lab'

function Outcome({ trace }: { trace: Trace }) {
  const n = trace.bookings.length
  return (
    <td className={trace.passed ? 'ok' : 'bad'}>
      <div>
        {trace.passed ? <CircleCheck /> : <CircleX />}
        {totalPrice(n)}
      </div>
      <small>{n === 1 ? '1 ticket' : n + ' tickets'}</small>
    </td>
  )
}

// Previewing a different retry policy should never change the active replay.
export function DecisionTable({
  config,
  replay,
}: {
  config: Config
  replay: (decision: Decision, safe: boolean) => void
}) {
  const [safe, setSafe] = useState(config.safe)
  const rows = decisions.map((decision) => {
    const options = { ...config, safe, decision }
    return { decision, primary: simulate(options), alternate: twin(options) }
  })
  const passing = rows.filter((row) => row.primary.passed && row.alternate.passed)
  const summary = !passing.length
    ? 'Every choice can fail at this delay. Turn on safe retries to see what changes.'
    : passing.length === decisions.length
      ? 'All three choices work here. A recovery worker finishes the order even if the agent gives up.'
      : 'Checking status works here because the first ticket is already on file.'
  return (
    <>
      <p>
        The agent sees the same timeout in both histories. Choose a row to replay that decision.
      </p>
      <div className="row policy-preview">
        <span>
          {examples[config.scenario].delay} · {ms(config.delay)}
        </span>
        <button
          className="row"
          role="switch"
          aria-label="Preview safe retries"
          aria-checked={safe}
          onClick={() => setSafe(!safe)}
        >
          Safe retries{' '}
          <span className="switch" aria-hidden>
            <span />
          </span>
        </button>
      </div>
      <div className="decision-table">
        <table aria-label="Order totals by decision">
          <thead>
            <tr>
              <th scope="col">Decision</th>
              <th scope="col">{historyLabel(rows[0].primary)}</th>
              <th scope="col">{historyLabel(rows[0].alternate)}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ decision, primary, alternate }) => (
              <tr key={decision}>
                <th scope="row">
                  <button
                    aria-label={'Replay ' + labels[decision]}
                    onClick={() => replay(decision, safe)}
                  >
                    <Play fill="currentColor" />
                    {labels[decision]}
                  </button>
                </th>
                <Outcome trace={primary} />
                <Outcome trace={alternate} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="panel-caption" aria-live="polite">
        {passing.length ? <Check className="ok" /> : <CircleX className="bad" />}
        {summary}
      </p>
    </>
  )
}
