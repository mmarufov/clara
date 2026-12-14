import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { parseConfig, replay, search, simulate, twin, type Trace } from '@clara/engine'
import { check, type Trial } from './index.js'

const usage = `Usage:
  clara init                         Create a local clara.config.ts example
  clara check [--config FILE]        Run your local check
  clara check --scenario NAME        Run a built-in scenario (double, late, race)
      [--decision retry|check|stop] [--safe] [--twin] [--seed N] [--delay MS] [--search]
  clara replay FILE [--config FILE]  Verify an engine or local trace

Use --out FILE with check to save the first failure or the first successful run.
Local checks execute trusted TypeScript code. Traces can contain private data.
Exit status: 0 passed, 1 invariant failed, 2 invalid input or execution error.`

type Result = Trace | Trial<unknown>

function report(result: Result) {
  const label =
    'fault' in result
      ? `${result.name} / ${result.fault}  ${result.violations.join(', ')}`
      : `${result.config.scenario} / ${result.world} / ${result.config.decision} / ${result.config.delay}ms / seed ${result.config.seed}  ${result.summary}`
  console.log(`${result.passed ? 'PASS' : 'FAIL'}  ${label.trim()}`)
}

function integer(value: string) {
  if (!/^\d+$/.test(value)) throw new Error('Expected an unsigned integer')
  return Number(value)
}

async function loadCheck(file: string) {
  // Paths come only from the caller or the current working directory, never
  // the data in an imported trace.
  const mod = await import(pathToFileURL(resolve(file)).href)
  const spec = mod.default?.default ?? mod.default
  if (!spec || !['tools', 'agent', 'invariant'].every((key) => typeof spec[key] === 'function'))
    throw new Error('Default export must provide tools, agent, and invariant functions')
  return spec
}

async function verify(file: string, config: string): Promise<Result> {
  const input = JSON.parse(await readFile(file, 'utf8'))
  if (input?.kind !== 'clara.check') return replay(input)
  if (input.version !== 1) throw new Error('Unsupported local trace version')
  const spec = await loadCheck(config)
  const { trials } = await check({ ...spec, faults: [input.fault] })
  const [result] = trials
  if (!result || !isDeepStrictEqual(input, result))
    throw new Error(
      'Replay differs from the saved trial. Run check to inspect the current implementation.',
    )
  return result
}

export async function run(args: string[]): Promise<number> {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      config: { type: 'string' },
      scenario: { type: 'string' },
      decision: { type: 'string' },
      seed: { type: 'string' },
      delay: { type: 'string' },
      safe: { type: 'boolean' },
      twin: { type: 'boolean' },
      search: { type: 'boolean' },
      out: { type: 'string' },
    },
  })
  const [command, file] = positionals
  if (values.help || !command) {
    console.log(usage)
    return 0
  }
  const config = values.config ?? 'clara.config.ts'
  const builtIn = ['decision', 'seed', 'delay', 'safe', 'twin', 'search'].some(
    (key) => key in values,
  )
  if (builtIn && !values.scenario) throw new Error('Specify --scenario with built-in options')
  if (values.twin && values.search) throw new Error('--search already checks both worlds')
  if (values.scenario && values.config) throw new Error('Use either --scenario or --config')
  if (command !== 'check' && (values.scenario || values.out)) throw new Error(usage)
  if (positionals.length !== (command === 'replay' ? 2 : 1)) throw new Error(usage)

  switch (command) {
    case 'init': {
      await copyFile(
        new URL('../examples/notifications.ts', import.meta.url),
        config,
        constants.COPYFILE_EXCL,
      )
      console.log(`Created ${config}. Run clara check, then try deduplicate = true.`)
      return 0
    }
    case 'replay': {
      if (!file) throw new Error(usage)
      const result = await verify(file, config)
      console.log('Reproduced saved trace')
      report(result)
      return result.passed ? 0 : 1
    }
    case 'check': {
      let results: Result[]
      if (values.scenario) {
        const initial = parseConfig({
          scenario: values.scenario,
          decision: values.decision ?? 'retry',
          delay: integer(values.delay ?? '1600'),
          seed: integer(values.seed ?? '1'),
          safe: values.safe ?? false,
        })
        const scan = values.search ? search(initial) : null
        if (scan) console.log(`${scan.failures} failed of ${scan.count} schedules. ${scan.bounds}`)
        const execute = scan?.exampleWorld === 'twin' || values.twin ? twin : simulate
        results = [execute(scan?.example ?? initial)]
      } else {
        results = (await check(await loadCheck(config))).trials
      }
      results.forEach(report)
      const failed = results.find((t) => !t.passed)
      if (values.out) {
        const json = JSON.stringify(failed ?? results[0], null, 2)
        await writeFile(values.out, json + '\n', { mode: 0o600 })
        console.log(`Saved ${values.out}`)
      }
      return failed ? 1 : 0
    }
    default:
      throw new Error(usage)
  }
}
