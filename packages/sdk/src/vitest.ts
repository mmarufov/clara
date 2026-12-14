import { expect, test } from 'vitest'
import { simulate, twin, type Config, type World } from '@clara/engine'
import type { Report } from './index.js'

declare module 'vitest' {
  interface Matchers<R, T> {
    toBeReliable(): R
  }
}

expect.extend({
  toBeReliable(report: Report<unknown>) {
    const failures = report.trials.filter((trial) => !trial.passed)
    return {
      pass: failures.length === 0,
      message: () =>
        failures.length === 0
          ? 'Expected a failing Clara check'
          : failures
              .map((trial) => `${trial.name} (${trial.fault}): ${trial.violations.join(', ')}`)
              .join('\n'),
    }
  },
})

/** A generated test runs the schedule again and checks its ledger. */
export function testScenario(name: string, config: Config, world: World = 'primary') {
  test(name, () => {
    const trace = world === 'twin' ? twin(config) : simulate(config)
    expect(trace.passed, trace.summary).toBe(true)
  })
}
