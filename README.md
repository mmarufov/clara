# Clara

**A timeout leaves an agent guessing. Clara shows both outcomes.**

Give an AI agent $120 to buy one festival ticket. The confirmation times out. Retry, check the order, or stop. Clara runs that choice against two simulated services. One has already issued the ticket. The other never got the order.

![One retry, two histories. A delayed reply leads to two tickets while a lost request leads to one](docs/double-booking.png)

Retrying can turn a $120 order into $240 worth of tickets. Compare the two outcomes, drag the timeline to inspect the writes, then export the failing history as a Vitest regression test. The playground runs in the browser without authentication or inference costs.

## Start locally

Use Node.js 24 and pnpm 11.24.0. From this directory run

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://localhost:3000) and choose **Retry**. Use **Compare choices** to see the ticket count and cost for all three decisions. Preview **Safe retries** and choose a row to replay it. Closing the preview keeps your original settings.

- **Find a failure** tests delays from 100 to 3,000 milliseconds. Try it before and after **Apply fix**. Drag the slider or type an exact delay into its value field.
- **Inspector** starts with what the agent can see. Click a timeline event to reveal the service's records. Arrow keys on the playhead move between event times.
- Press **1**, **2** or **3** to retry, check status or give up. Use the arrows beside the title to change scenarios.
- **Share** encodes the settings and paused position in the URL fragment. A local URL only works on a machine serving Clara on that port.

| Experiment | What goes wrong | Change to test |
| --- | --- | --- |
| Double booking | The service commits and the receipt arrives too late. The agent retries. | Use a unique key per purchase and atomically reuse the first result. |
| The last seat | Independent buyers read the same inventory before either writes. | Check remaining inventory and reserve in one atomic operation. |
| Late confirmation | A status lookup sees nothing. The original purchase commits after the retry. | Reuse the original purchase key even when a lookup misses. |

**Give up** stops the agent. With safe retries enabled, a recovery worker still completes the original purchase. This is different from a customer cancelling an order.

## Reproduce a failure from the terminal

```sh
pnpm clara check --scenario double --search --out failure.json
pnpm clara replay failure.json
pnpm clara check --scenario double --search --safe
```

The first two commands intentionally exit 1. The last command should pass. For a browser export, run `pnpm exec vitest run path/to/clara-double.test.ts` in this workspace. Set `safe` to true and rerun the same assertion.

## Test your own agent

```sh
pnpm clara init
pnpm clara check --out report.json
```

This creates a local TypeScript example that sends a simulated welcome email twice under certain faults. In `clara.config.ts`, change `deduplicate` to true, run the check again, then replace the example with your own isolated test service, agent and invariant. Open **Developer kit → Import JSON** to inspect the recorded events. Custom checks require the original local adapter to verify. Never connect a fault test to live orders, email or payments.

## How it works

- The [engine](packages/engine/README.md) schedules request delivery, commit and acknowledgement independently. It separates the agent's observations from the service ledger. Search runs in a Web Worker and skips equivalent schedules. Replay validates saved evidence by recomputing it.
- The [SDK and CLI](packages/sdk/README.md) exercise developer-supplied adapters against six conditions. Custom adapters run locally and use serial tool calls with delayed effects. The separate two-buyer fixture tests concurrency. The optional PostgreSQL store is for trusted server integrations.
- The [agent runner](packages/agent/README.md) uses AI SDK 7.1 to capture one recovery choice. The default playground uses deterministic policies. The CLI supports scripted fixtures, opt-in live AI Gateway inference, verified replay and a Workflow SDK batch entry point. Replay checks consistency. A model name in a file is unsigned.
- The [Next.js playground](apps/web) renders the same engine output. A public build needs no database, provider keys or upload service. Imported files stay in the browser. For Vercel, select the Next.js project in `apps/web` with access to the workspace packages outside the app directory.

## Verification

```sh
pnpm typecheck
pnpm test
pnpm test:postgres
pnpm build
pnpm exec playwright install chromium firefox webkit
pnpm test:e2e
```

The PostgreSQL checks create a disposable cluster with two independent connections. Install PostgreSQL with `initdb` and `pg_ctl` on PATH and run as a non-root user. The browser suite starts a development server on port 3572 or accepts `CLARA_BASE_URL` for an existing production build.

The unpruned simulation matrix tests 81,228 schedules per implementation. It covers seven scenario and decision pairs, 2,901 delay values, two seeds and two histories. The tests expect 24,950 ledger violations before correction and zero after. Repeated equivalent outcomes are included. These counts describe the fixture set, and cannot estimate real-world failure rates. See [the breakdown](packages/engine/README.md#verification).

## Record the walkthrough

With the site running and Chromium, FFmpeg and FFprobe installed, run

```sh
CLARA_BASE_URL=http://localhost:3000 pnpm demo
```

The recording script drives real browser controls, draws a visible cursor and downloads the regression test. It writes a silent 30-second H.264 video and two screenshots under `.context/`.

## Background

[Vercel's agent evaluation guide](https://vercel.com/blog/agent-evals) describes checking independent service state. The [LIMBO study](https://arxiv.org/abs/2609.29095) explores ambiguous tool calls and duplicate effects. Clara implements its own bounded simulations and does not reproduce the study's model benchmark.

The ticket combines an [AI-generated festival illustration](apps/web/public/solstice.webp) with SVG typography and [Anton](apps/web/public/anton-license.txt). Bookings are fictional. The UI multiplies the number of issued tickets by a $120 face value. The engine verifies ticket counts and never processes payments.
