import type { CheckSpec } from '@clara/sdk'

type Email = { intentId: string; to: string; subject: string }
type Receipt = { messageId: number }
type Message = Email & Receipt

const email: Email = {
  intentId: 'welcome-42',
  to: 'sam@example.test',
  subject: 'Welcome!',
}

// Start with the bug. Change to true and rerun the very same faults.
const deduplicate = false

const spec: CheckSpec<Email, Receipt, Message[]> = {
  name: 'One welcome email per signup',
  tools() {
    const inbox: Message[] = []
    const find = (input: Email) => inbox.find((item) => item.intentId === input.intentId)
    return {
      commit(input) {
        const existing = find(input)
        if (deduplicate && existing) return { messageId: existing.messageId }
        const messageId = inbox.length + 1
        inbox.push({ ...input, messageId })
        return { messageId }
      },
      status(input) {
        const message = find(input)
        return message ? { messageId: message.messageId } : null
      },
      snapshot: () => inbox,
    }
  },
  async agent({ write, status }) {
    const result = await write(email)
    if (!result.ok && !(await status(email))) await write(email)
  },
  invariant({ ledger }) {
    if (ledger.length !== 1) return [`Expected one email, got ${ledger.length}`]
    const [message] = ledger
    return message?.to === email.to && message.subject === email.subject
  },
}

export default spec
