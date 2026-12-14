// Keep this module safe to load in the browser. The recording cannot provide code,
// tool implementations, or a verdict. Only the local engine may grade the ledger.
import { replay, twin, type Config, type Trace } from '@clara/engine'
import { z } from 'zod'

export const fixtureModel = 'fixture/scripted-v1'
export const modelId = z
  .string()
  .regex(/^[\w.-]+\/[\w.:-]+$/)
  .max(140)
export const decisionSchema = z.enum(['retry', 'check', 'stop'])
export const trialSchema = z.strictObject({
  scenario: z.enum(['double', 'late']),
  safe: z.boolean(),
  delay: z.number().int().min(1000).max(3000),
  seed: z.number().int().min(0).max(0xffffffff),
})

const envelope = z.strictObject({
  format: z.literal('clara-agent-v1'),
  source: z.enum(['fixture', 'gateway']),
  model: modelId,
  timestamp: z.iso.datetime(),
  decision: decisionSchema,
  usage: z.strictObject({
    inputTokens: z.number().int().nonnegative().nullable(),
    outputTokens: z.number().int().nonnegative().nullable(),
  }),
  trace: z.unknown(),
})

export type Trial = z.infer<typeof trialSchema>
export type Recording = z.infer<typeof envelope> & { trace: Trace }
export type Evaluation = Recording & { config: Config; twin: Trace; passed: boolean }

export function replayRecording(input: unknown): Evaluation {
  const data = envelope.parse(typeof input === 'string' ? JSON.parse(input) : input)
  if ((data.source === 'fixture') !== (data.model === fixtureModel)) {
    throw new Error('Recording model and source disagree.')
  }
  const trace = replay(data.trace)
  const { decision, ...trial } = trace.config
  trialSchema.parse(trial)
  if (trace.world !== 'primary' || decision !== data.decision) {
    throw new Error('Recording and executed tool call disagree.')
  }
  const other = twin(trace.config)
  return {
    ...data,
    trace,
    config: trace.config,
    twin: other,
    passed: trace.passed && other.passed,
  }
}
