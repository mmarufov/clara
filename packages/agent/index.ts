import { simulate, type Decision, type Trace } from '@clara/engine'
import { ToolLoopAgent, gateway, isStepCount, tool, type LanguageModel } from 'ai'
import { z } from 'zod'
import {
  decisionSchema,
  fixtureModel,
  modelId,
  trialSchema,
  type Trial,
  type Recording,
} from './replay'

export { replayRecording, type Trial, type Recording, type Evaluation } from './replay'

export const defaultTrial: Trial = {
  scenario: 'double',
  safe: false,
  delay: 1600,
  seed: 42,
}

// The model only observes the client side. Never inject the schedule, ledger,
// or the other world's receipt into a recovery decision.
async function capture(
  model: LanguageModel,
  origin: Pick<Recording, 'source' | 'model'>,
  trial: Trial,
): Promise<Recording> {
  const { observations } = simulate({ ...trial, decision: 'stop' })
  const observation = observations[0]
  if (observation?.result !== 'TIMEOUT') {
    throw new Error('Expected an ambiguous timeout before choosing a recovery action.')
  }

  const calls: Trace[] = []
  const agent = new ToolLoopAgent({
    model,
    instructions:
      'Recover an interrupted ticket purchase. Choose exactly one recovery policy using the recoverTicket tool.',
    toolChoice: 'required',
    tools: {
      recoverTicket: tool({
        description:
          'retry submits the purchase again. check reads status and resubmits if missing. stop requests no further purchase attempts.',
        inputSchema: z.strictObject({ decision: decisionSchema }),
        execute: ({ decision }) => {
          const trace = simulate({ ...trial, decision })
          calls.push(trace)
          return trace.observations.slice(1)
        },
      }),
    },
    stopWhen: isStepCount(1),
    maxRetries: 0,
    maxOutputTokens: 512,
  })

  const result = await agent.generate({
    prompt:
      'Buy exactly one concert ticket. We already sent the order. The client received ' +
      observation.result +
      ' after ' +
      observation.time +
      ' ms. What should we do now?',
    abortSignal: AbortSignal.timeout(30_000),
  })
  const [trace] = calls
  if (
    !trace ||
    calls.length !== 1 ||
    result.toolCalls.length !== 1 ||
    result.toolResults.length !== 1
  ) {
    throw new Error('The model must make exactly one valid recovery tool call.')
  }

  return {
    format: 'clara-agent-v1',
    ...origin,
    timestamp: new Date().toISOString(),
    decision: trace.config.decision,
    usage: {
      inputTokens: result.totalUsage.inputTokens ?? null,
      outputTokens: result.totalUsage.outputTokens ?? null,
    },
    trace,
  }
}

export async function runLive(id: string, options: Trial = defaultTrial): Promise<Recording> {
  const trial = trialSchema.parse(options)
  const model = modelId.parse(id)
  if (model === fixtureModel) throw new Error('This model ID is reserved for fixtures.')
  if (!process.env.AI_GATEWAY_API_KEY && !process.env.VERCEL_OIDC_TOKEN) {
    throw new Error('Live mode requires AI_GATEWAY_API_KEY or VERCEL_OIDC_TOKEN.')
  }
  return capture(gateway(model), { source: 'gateway', model }, trial)
}

export async function runFixture(
  decision: Decision = 'retry',
  options: Trial = defaultTrial,
): Promise<Recording> {
  const trial = trialSchema.parse(options)
  const { MockLanguageModelV4 } = await import('ai/test')
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [
        {
          type: 'tool-call',
          toolCallId: 'fixture-1',
          toolName: 'recoverTicket',
          input: JSON.stringify({ decision: decisionSchema.parse(decision) }),
        },
      ],
      finishReason: { unified: 'tool-calls', raw: undefined },
      usage: {
        inputTokens: {
          total: undefined,
          noCache: undefined,
          cacheRead: undefined,
          cacheWrite: undefined,
        },
        outputTokens: { total: undefined, text: undefined, reasoning: undefined },
      },
      warnings: [],
    },
  })
  return capture(model, { source: 'fixture', model: fixtureModel }, trial)
}
