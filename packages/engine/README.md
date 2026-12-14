# @clara/engine

Clara's browser and Node simulation share a deterministic clock. No database,
wall clock, network connection or model call is required. This package models
three specific test environments. Use the SDK for custom tool adapters.

```ts
import {
  simulate, twin, compareHistories, minimize, replay, search, type Config
} from '@clara/engine'

const config: Config = {
  scenario: 'double',
  decision: 'retry',
  delay: 1600,
  seed: 1,
  safe: false
}

const a = simulate(config)
const b = twin(config)
const ambiguity = compareHistories(a, b)
// Both saw TIMEOUT at 1000 ms. One ledger had a ticket. The other had none.
console.log(ambiguity?.counts) // [1, 0]
console.log(a.bookings.length, b.bookings.length) // 2, 1
console.log(minimize(a).config.delay) // 1000

const result = search({ ...config, safe: true })
console.log(result.failures) // 0 within this schedule space
console.log(replay(JSON.stringify(a)).passed) // false, reproducing the bug
```

## Model

Each clock task runs atomically. The event queue orders tasks by virtual
milliseconds. A deadline wins an exact tie with a response. Other same-time
tasks use a deterministic ordering derived from the unsigned 32-bit seed and
the timestamp. The same input always produces the same trace.

The **events** log includes all lanes. Only **observations** reach the agent.
The verifier independently inspects **bookings** after every pending task
drains, including any late writes. A passing run requires exactly one issued
ticket for an eligible buyer. A verdict describes the ledger. An agent can fail
to receive confirmation even when that ledger is correct.

| Scenario | Primary | Twin | Correction |
| --- | --- | --- | --- |
| `double` | The write commits at 50 ms. The receipt arrives at `delay`. | If the deadline is reached, the original request drops before commit. | Atomically reuse the ticket for the same purchase key. |
| `late` | The first write commits at `delay`. Its receipt is delivered in a separate task at the same instant. | A deadline hides an original request dropped before commit. | Apply the purchase key to both writes, whichever arrives first. |
| `race` | A reads at 50 ms and writes at `delay`. B reads at 500 ms and writes at 600 ms. | B starts 100 ms after A's write. | Check availability and update inventory in one atomic task. |

For a single buyer, the timeout is 1,000 ms. A `retry` submits another
purchase. A `check` reads the ledger at 1,030 ms and retries only on a miss.
A `stop` ends the agent's attempts. With the correction enabled, a recovery
worker still completes the original intent with the same key. Stopping the
agent does not cancel the customer's order. The two-buyer race has no timeout
decision. Its buyers have different purchase keys.

## Scope of search and replay

- `search(config)` fixes scenario, decision and correction. It considers each
  integer delay in [100, 3000], both worlds, and the two tie orderings. The
  second ordering flips the seed's low bit. There is one independent ordering
  choice per collision in these scenarios.
- `count` and `failures` refer to executed schedules. `pruned` counts omitted
  equivalents. A second ordering is unnecessary when no tasks tie. For
  single-buyer runs below the deadline the worlds match. At or above the
  deadline the dropped-request world has no remaining delay-dependent task.
  These counts are coverage statistics, not estimates of production risk.
- `example` is the lowest-delay failing configuration, or null. Use
  `exampleWorld` to select `simulate` or `twin` when reproducing the failure.
  `minimize(trace)` retains the saved seed, world and violations.
- `replay` accepts a version 1 trace or JSON text. It rebuilds the trace and
  rejects any difference, including an altered verdict. Replay checks
  consistency, not provenance. No imported code is evaluated.

A clean search only covers these bounded fixtures. It does not guarantee
correctness against an arbitrary external service.

## Verification

From the workspace root run `pnpm --filter @clara/engine test` and
`pnpm --filter @clara/engine build`.

The full virtual-time matrix in `index.test.ts` independently counts ledger
size before pruning equivalent schedules. Each policy runs 81,228 simulations
across seven scenario and decision combinations, 2,901 delay values, two
seeds (0 and 1), and both worlds. The race uses only one decision setting
because it does not prompt the buyer.

| Scenario | Decision | Violations before correction | Violations after correction |
| --- | --- | ---: | ---: |
| Double booking | Retry | 4,002 | 0 |
| Double booking | Check | 0 | 0 |
| Double booking | Stop | 4,002 | 0 |
| Late confirmation | Retry | 4,002 | 0 |
| Late confirmation | Check | 3,941 | 0 |
| Late confirmation | Stop | 4,002 | 0 |
| Last seat | Two buyers | 5,001 | 0 |
| **All fixtures** | | **24,950** | **0** |

These are simulated test case counts. Repeated equivalent outcomes are
included. The suite also confirms that the pruned search reaches the same
earliest violating delay as the raw matrix in every row.
