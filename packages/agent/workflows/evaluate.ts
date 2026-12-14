import type { Decision } from '@clara/engine'
import { runFixture, runLive, replayRecording, type Recording, type Trial } from '../index'

type Source = { source: 'fixture'; decision: Decision } | { source: 'gateway'; model: string }

async function evaluateStep(source: Source, trial: Trial) {
  'use step'
  console.log('Running Clara trial', source.source, trial.scenario, trial.seed)
  if (source.source === 'fixture') return runFixture(source.decision, trial)
  if (source.source === 'gateway') return runLive(source.model, trial)
  throw new Error('Expected fixture or gateway')
}

// A response lost after the provider processed the request could cost another
// inference. Capture only once. A replay of the verifier is free and deterministic.
evaluateStep.maxRetries = 0

async function verifyStep(recording: Recording) {
  'use step'
  const result = replayRecording(recording)
  console.log('Clara verification', result.passed)
  return { recording, passed: result.passed, twinViolations: result.twin.violations }
}

export async function evaluateBatch(source: Source, trials: Trial[]) {
  'use workflow'
  if (!Array.isArray(trials) || trials.length < 1 || trials.length > 8) {
    throw new Error('Pass between 1 and 8 trials.')
  }
  const results = []
  for (const trial of trials) {
    const recording = await evaluateStep(source, trial)
    results.push(await verifyStep(recording))
  }
  return results
}
