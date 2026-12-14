// Integration tests use their own short-lived cluster, never DATABASE_URL.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from 'pg'
import { simulate, twin, type Scenario } from '@clara/engine'
import { experimentsFor, initializeExperimentTable } from '../src/server/experiments.js'

const base = fileURLToPath(new URL('../../../.context/tmp/', import.meta.url))
await mkdir(base, { recursive: true })
const socket = await mkdtemp(join(base, 'sdk-pg-'))
const data = join(socket, 'data')
const clients = Array.from(
  { length: 2 },
  () =>
    new Client({
      host: socket,
      port: 5432,
      database: 'postgres',
      user: 'clara',
      ssl: false,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 5_000,
    }),
)
const [a, b] = clients as [Client, Client]

async function compare(scenario: Scenario, safe: boolean) {
  const { rows } = await a.query('SELECT count(*)::int AS count FROM bookings')
  const count = rows[0].count
  const expected = simulate({
    scenario,
    safe,
    seed: 1,
    delay: 1600,
    decision: scenario === 'late' ? 'check' : 'retry',
  })
  assert.equal(count, safe ? 1 : 2, 'Unexpected number of committed bookings')
  assert.equal(count, expected.bookings.length, 'PostgreSQL and simulation diverged')
  assert.equal(expected.passed, safe)
  console.log(
    `PASS ${scenario} / ${safe ? 'safe' : 'vulnerable'}: ${count} committed, matching simulation`,
  )
}

async function ambiguousCommit(safe: boolean, delayed: boolean) {
  await a.query('TRUNCATE bookings')
  await a.query('DROP INDEX IF EXISTS intent_once')
  if (safe) await a.query('CREATE UNIQUE INDEX intent_once ON bookings (intent)')
  const insert = `INSERT INTO bookings (intent) VALUES ('buy-1') ON CONFLICT DO NOTHING`
  await a.query('BEGIN')
  await a.query(insert)
  if (!delayed) {
    // The first ACK is ignored, so a second connection retries.
    await a.query('COMMIT')
    await b.query(insert)
  } else {
    // Session B cannot yet observe A's pending transaction.
    const before = await b.query('SELECT * FROM bookings')
    assert.equal(before.rowCount, 0)
    const retry = b.query(insert)
    await Promise.all([retry, a.query('COMMIT')])
  }
  await compare(delayed ? 'late' : 'double', safe)
}

async function race(safe: boolean) {
  await a.query('TRUNCATE bookings')
  await a.query('UPDATE inventory SET seats = 1')
  await Promise.all(clients.map((c) => c.query('BEGIN')))
  // Barrier: both contenders must see one available seat before either writes.
  const reads = await Promise.all(clients.map((c) => c.query('SELECT seats FROM inventory')))
  assert.deepEqual(
    reads.map((r) => r.rows[0].seats),
    [1, 1],
  )
  await Promise.all(
    clients.map(async (c, i) => {
      const update = safe
        ? 'UPDATE inventory SET seats = seats - 1 WHERE seats > 0'
        : 'UPDATE inventory SET seats = 0'
      const { rowCount } = await c.query(update)
      if (rowCount) await c.query('INSERT INTO bookings (intent) VALUES ($1)', [`buyer-${i}`])
      await c.query('COMMIT')
    }),
  )
  assert.equal((await a.query('SELECT seats FROM inventory')).rows[0].seats, 0)
  await compare('race', safe)
}

async function storedExperiments() {
  await initializeExperimentTable(a)
  const first = experimentsFor(a, 'owner-1')
  const retry = experimentsFor(b, 'owner-1')
  const other = experimentsFor(a, 'owner-2')
  const trace = simulate({
    scenario: 'double',
    decision: 'retry',
    safe: false,
    delay: 1600,
    seed: 1,
  })
  const alternate = twin(trace.config)
  const saves = await Promise.all([
    first.save('demo', trace),
    retry.save('demo', JSON.stringify(trace)),
  ])
  assert.deepEqual(saves.sort(), ['created', 'unchanged'])
  assert.equal(await other.read('demo'), null)
  assert.equal(await other.save('demo', alternate), 'created')
  await assert.rejects(first.save('demo', alternate), /already used/)
  assert.deepEqual(await first.read('demo'), trace)
  assert.deepEqual(await other.read('demo'), alternate)
  const result = await a.query('SELECT count(*)::int AS count FROM clara_experiments')
  assert.equal(result.rows[0].count, 2)
  console.log('PASS experiment store: concurrent retry, immutable traces, owner isolation')
}

let started = false
try {
  execFileSync('initdb', [
    '-D',
    data,
    '-U',
    'clara',
    '--auth-local=trust',
    '--auth-host=reject',
    '--no-locale',
  ])
  execFileSync('pg_ctl', [
    '-D',
    data,
    '-l',
    join(socket, 'postgres.log'),
    '-o',
    `-h '' -k '${socket}' -p 5432`,
    '-w',
    'start',
  ])
  started = true
  await Promise.all(clients.map((c) => c.connect()))
  console.log('PostgreSQL', (await a.query('SHOW server_version')).rows[0].server_version)
  await storedExperiments()
  await a.query('CREATE TABLE bookings (intent text NOT NULL)')
  await a.query('CREATE TABLE inventory (seats integer NOT NULL CHECK (seats >= 0))')
  await a.query('INSERT INTO inventory VALUES (1)')
  for (const safe of [false, true]) {
    await ambiguousCommit(safe, false)
    await ambiguousCommit(safe, true)
    await race(safe)
  }
} finally {
  if (started) {
    await Promise.allSettled(clients.map((c) => c.end()))
    execFileSync('pg_ctl', ['-D', data, '-m', 'fast', '-w', 'stop'])
  }
  await rm(socket, { recursive: true, force: true })
}
