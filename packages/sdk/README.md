# Clara SDK

Replay a saved Clara booking trace or exercise your own agent against an isolated test service. The local SDK does not send requests to Clara or require a model key.

## Run an experiment

Run these from the workspace root after `pnpm install`. The first command intentionally exits 1 because the vulnerable schedule issues two tickets.

```sh
pnpm clara check --scenario double --decision retry --delay 1600 --out failure.json
pnpm clara replay failure.json
pnpm clara check --scenario double --decision retry --delay 1600 --safe
pnpm clara check --scenario late --decision check --search
pnpm clara check --scenario double --decision stop --twin
```

Use `--scenario double|late|race`, `--decision retry|check|stop`, `--delay 100..3000`, and unsigned 32-bit `--seed`. The built-in `--search` checks both worlds and both tie orders, pruning equivalent schedules. It reports the number of trials and picks a shortest failing delay as the reproducer. `--safe` switches to the corrected service.

A saved engine trace from the browser works directly with `pnpm clara replay path/to/trace.json`. Replay recomputes the schedule and validates observations, events and ledger against the file. Reproducing a failed run still exits 1.

## Check a local agent

```sh
pnpm clara init
pnpm clara check --out first-failure.json
pnpm clara replay first-failure.json
```

`init` creates `clara.config.ts` without overwriting an existing file. It contains a local email service and a status-checking agent. Set `deduplicate = true` and run `pnpm clara check` again to verify the fix. Use `--config path/to/file.ts` to load a different trusted module with either check or replay. A local replay loads code only from the designated config and verifies the same fault against a fresh service. A changed implementation can produce a different trace, which replay rejects. Use check to test the new implementation.

These commands execute local TypeScript with your account's permissions. Keep adapters isolated from real bookings, messaging and payments. Trace files contain tool arguments, results and final state. Use synthetic inputs and review files before sharing.

Exit codes are 0 for a pass, 1 for a reproduced violation and 2 for invalid input, execution errors or a mismatched replay. `--out` saves the first failure or the first passing trial when all pass.

## Programmatic checks

In a sibling workspace that depends on `@clara/sdk`, define a fresh service per trial and supply the actual retry policy as the agent. This example wraps an in-memory event sink.

```ts
import { clara } from '@clara/sdk'
import '@clara/sdk/vitest'
import { expect, test } from 'vitest'

test('one reminder per appointment', async () => {
  const report = await clara.check({
    tools() {
      const reminders = new Set<string>()
      return {
        commit(id: string) {
          reminders.add(id)
          return { id }
        },
        snapshot: () => [...reminders],
      }
    },
    async agent({ write }) {
      const result = await write('appointment-1')
      if (!result.ok) await write('appointment-1')
    },
    invariant: ({ ledger }) => ledger.length === 1 && ledger[0] === 'appointment-1',
  })
  expect(report).toBeReliable()
})
```

A check runs each selected fault in a clean service. The default matrix exercises all six cases. To narrow it, pass a `faults` array. These faults affect the first write only.

| Fault | Effect seen by the service |
| --- | --- |
| `none` | Writes receive their actual result. |
| `before-commit` | The first request never reaches the service. |
| `lost-response` | The write commits, then the agent sees a timeout. |
| `late-commit` | The first write commits 2,000 virtual milliseconds after submission, including if the agent has stopped. |
| `stale-read` | A committed write times out and the first status lookup returns null. |
| `duplicate-delivery` | The same write reaches the service twice. The agent receives the first receipt. |

Timeouts happen after 1,000 virtual milliseconds. Use `await wait(ms)` and `now()` from the agent tools for virtual time. Await one operation at a time. The local SDK exercises serial decisions and delayed effects. The separate built-in race scenario covers concurrent buyers.

The service implements `commit(input)`, `snapshot()`, and optionally `status(input)` and `close()`. Each may be asynchronous. Inputs, receipts and ledger snapshots must be plain JSON data. Keep clock, randomness and external services deterministic for replay. The invariant receives a copy of the final ledger, fault and events and returns a boolean or a list of violations. It runs after pending writes settle.

To run a browser-exported regression test in this checkout, save it under `packages/sdk/test/booking.test.ts` and run `pnpm --filter @clara/sdk test`. The Vitest helper accepts the same engine configuration and an optional third argument, `'primary'` or `'twin'`.

```ts
import { testScenario } from '@clara/sdk/vitest'

testScenario('retry keeps one ticket', {
  scenario: 'double',
  decision: 'retry',
  delay: 1600,
  seed: 1,
  safe: true,
})
```

## Verify real transactions

```sh
pnpm --filter @clara/sdk test
pnpm --filter @clara/sdk test:postgres
```

The second command needs a local PostgreSQL installation with `initdb` and `pg_ctl` on PATH. Run it as a non-root user on macOS or Linux. It creates a disposable cluster inside `.context/tmp`, accepts only Unix socket connections inside its temporary directory, and removes the cluster after testing. No application database credentials are used.

Two independent clients check three controlled transaction schedules with and without protections. An ignored receipt and an uncommitted purchase exercise uniqueness on the intent ID. Two readers that both see one available seat exercise a conditional inventory update. Each test compares the actual committed row count with the corresponding built-in simulation and independently asserts the expected count. These tests verify the demonstration SQL for those schedules.

## Optional server-side experiment records

`src/server/experiments.ts` is an internal server module for persisting built-in engine traces. The browser demo does not use a database. A trusted deployment can pass a PostgreSQL client or pool to `initializeExperimentTable(db)` once during provisioning, then grant the application role SELECT and INSERT on `clara_experiments`.

The caller must authenticate and authorize every request, derive the owner ID from the authenticated session, and call `experimentsFor(db, ownerId)` for that owner. This module provides no authentication or HTTP routes. IDs contain 1 to 128 letters, digits, underscores, hyphens or colons and start with a letter or digit.

`save(id, trace)` replays the versioned evidence before insertion. With PostgreSQL's default READ COMMITTED isolation, an identical retry returns `unchanged` and a different trace for the same key raises an error. `read(id)` revalidates the stored trace or returns null if absent for this owner. The PostgreSQL test above checks two simultaneous saves, ownership boundaries and conflict handling.
