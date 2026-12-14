import { expect, it, vi } from 'vitest'
import { simulate } from '@clara/engine'
import { experimentsFor } from '../src/server/experiments.js'

const trace = simulate({ scenario: 'double', decision: 'retry', safe: false, delay: 1600, seed: 1 })

it('rejects malformed IDs, unsupported versions and edited traces before database access', async () => {
  const db = { query: vi.fn() }
  expect(() => experimentsFor(db, '')).toThrow('Invalid')
  const store = experimentsFor(db, 'tenant:42')
  await expect(store.read('id with spaces')).rejects.toThrow('Invalid')
  await expect(store.save('x'.repeat(129), trace)).rejects.toThrow('Invalid')
  await expect(store.save('demo', { ...trace, version: 42 })).rejects.toThrow('version')
  await expect(store.save('demo', { ...trace, bookings: [] })).rejects.toThrow('diverged')
  expect(db.query).not.toHaveBeenCalled()
})

it('validates stored evidence again and propagates database errors', async () => {
  const query = vi
    .fn()
    .mockResolvedValueOnce({ rows: [{ trace: { ...trace, events: [] } }] })
    .mockRejectedValueOnce(new Error('offline'))
  const store = experimentsFor({ query }, 'tenant:42')
  await expect(store.read('demo')).rejects.toThrow('diverged')
  await expect(store.save('demo', trace)).rejects.toThrow('offline')
})
