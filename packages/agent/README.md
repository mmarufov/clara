# Clara agent runner

Use the same timeout challenge in three modes. An offline fixture emits a scripted tool call through the AI SDK. A live run asks a model through Vercel AI Gateway. Replay runs the selected policy against the simulator again, with no inference.

## Try it locally

Run from the workspace root after `pnpm install`. Use absolute paths since pnpm runs the script in `packages/agent`. The runner never overwrites an existing recording.

```sh
mkdir -p .context/tmp
pnpm agent fixture --out "$PWD/.context/tmp/retry.json"
pnpm agent replay "$PWD/.context/tmp/retry.json"
```

Expect a failure on replay. The original order committed but its response was late. The agent retried and bought two tickets. In the alternate history, the request was dropped before commit, so retrying produced one.

```sh
pnpm agent fixture --decision retry --safe --out "$PWD/.context/tmp/keyed.json"
pnpm agent replay "$PWD/.context/tmp/keyed.json"
```

Expect both histories to pass with a stable intent key. Capture exits 0 once the file has been saved, even when the selected policy failed. Replay exits 0 if both histories pass and 1 if either fails. Invalid arguments or invalid recordings exit 2.

| Capture option | Default  | Meaning                                                                      |
| -------------- | -------- | ---------------------------------------------------------------------------- |
| `--scenario`   | `double` | `double` delays confirmation. `late` delays the commit itself.               |
| `--delay`      | 1600     | Virtual milliseconds, 1000 to 3000. Below 1000 there is no timeout decision. |
| `--seed`       | 42       | Unsigned 32-bit seed for equal-time events.                                  |
| `--safe`       | off      | Enable idempotency and reconciliation in the simulated service.              |
| `--decision`   | `retry`  | Fixture only. Also accepts `check` and `stop`.                               |

## Live trial

Set `AI_GATEWAY_API_KEY` or a valid `VERCEL_OIDC_TOKEN` in the local process. Configure a spending cap in AI Gateway before running repeated trials. A live call incurs provider costs. Set `MODEL_ID` to a tool-capable provider/model from the [Gateway catalog](https://vercel.com/ai-gateway/models).

```sh
pnpm agent live --model "$MODEL_ID" --scenario late --out "$PWD/.context/tmp/live.json"
pnpm agent replay "$PWD/.context/tmp/live.json"
```

The [AI SDK ToolLoopAgent](https://ai-sdk.dev/docs/agents/building-agents) gets a single decision after the initial simulated purchase times out. The model sees the timeout and the three recovery policies. It cannot see which service history occurred. The tool executes a simulated retry, status check with conditional retry, or stop. In safe mode a recovery worker can complete pending purchases even if the agent stops.

Each trial allows one generation, at most 512 output tokens, a 30-second abort signal and zero SDK retries. A missing, malformed or multiple tool decision invalidates the trial. No purchase goes to an external service. The last-seat race has no timeout decision and is excluded from these trials.

## What replay proves

The recording holds the requested model name, source, capture time, token counts when available, decoded decision and primary trace. It excludes credentials, provider headers and chain of thought. `replayRecording` validates the schema and compares the entire primary trace to a new execution, then independently runs its twin. The two ledgers are checked for exactly one booking for the intended customer. A matching trace shows reproducibility under that engine version. Attribution fields are unsigned and cannot prove that a particular provider authored a file.

## Optional durable evaluation

`pnpm --filter @clara/agent test` exercises `evaluateBatch` in the Workflow SDK local test runtime. The fixture test runs two trials with no provider calls. The CLI alone has no background service. In a [Workflow-enabled host](https://workflow-sdk.dev/), start a batch from trusted server code using the Workflow compiler on the TypeScript entrypoint.

```ts
import { start } from 'workflow/api'
import { defaultTrial } from '@clara/agent'
import { evaluateBatch } from '@clara/agent/workflow'

const job = await start(evaluateBatch, [
  { source: 'fixture', decision: 'retry' },
  [defaultTrial, { ...defaultTrial, safe: true }],
])
const results = await job.returnValue
```

To opt into live trials pass `{ source: 'gateway', model: modelId }`. Each job accepts 1 to 8 trials. It saves each capture as its own step with retries disabled and verifies that recording in a separate replayable step. Credentials stay in the step environment. Keep this invocation private and bound to authorized models and budgets. The browser demo exposes no inference endpoint.
