import { open, readFile, unlink } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { defaultTrial, runFixture, runLive } from './index'
import { decisionSchema, replayRecording, trialSchema } from './replay'

const help = `Usage:
  pnpm agent fixture [--decision retry|check|stop] --out FILE
  pnpm agent live --model PROVIDER/MODEL --out FILE
  pnpm agent replay FILE

Capture options: --scenario double|late --delay 1000..3000 --seed INTEGER --safe
Only live sends a model request. All services and purchases are simulated.
Use absolute paths when running through pnpm from another directory.`

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean' },
      out: { type: 'string' },
      model: { type: 'string' },
      decision: { type: 'string' },
      scenario: { type: 'string' },
      safe: { type: 'boolean' },
      delay: { type: 'string' },
      seed: { type: 'string' },
    },
  })
  const [command, file] = positionals
  if (values.help || !command) return console.log(help)
  if (command === 'replay') {
    if (!file || positionals.length !== 2 || Object.keys(values).length) throw new Error(help)
    const result = replayRecording(await readFile(file, 'utf8'))
    console.log(
      JSON.stringify(
        {
          mode: 'replay',
          source: result.source,
          model: result.model,
          decision: result.decision,
          primary: result.trace.summary,
          twin: result.twin.summary,
          passed: result.passed,
        },
        null,
        2,
      ),
    )
    if (!result.passed) process.exitCode = 1
    return
  }
  if (
    positionals.length !== 1 ||
    !values.out ||
    (command !== 'live' && command !== 'fixture') ||
    (command === 'live' && (!values.model || values.decision !== undefined)) ||
    (command === 'fixture' && values.model !== undefined)
  )
    throw new Error(help)
  const trial = trialSchema.parse({
    scenario: values.scenario ?? defaultTrial.scenario,
    safe: values.safe ?? defaultTrial.safe,
    delay: Number(values.delay ?? defaultTrial.delay),
    seed: Number(values.seed ?? defaultTrial.seed),
  })

  // Reserve the output before inference. An existing file should never cause
  // a charge, and a failed capture should not look like a successful recording.
  const destination = await open(values.out, 'wx', 0o600)
  try {
    const recording =
      command === 'live'
        ? await runLive(values.model!, trial)
        : await runFixture(decisionSchema.parse(values.decision ?? 'retry'), trial)
    const result = replayRecording(recording)
    await destination.writeFile(JSON.stringify(recording, null, 2) + '\n')
    console.log(
      `${result.source} · ${result.model} · ${result.decision} · ${result.passed ? 'PASS' : 'FAIL'} · ${values.out}`,
    )
  } catch (error) {
    await unlink(values.out)
    throw error
  } finally {
    await destination.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Agent run failed.')
  process.exitCode = 2
})
