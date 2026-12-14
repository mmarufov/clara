import { isDeepStrictEqual } from 'node:util'
import { replay, type Trace } from '@clara/engine'

interface Database {
  query(sql: string, values?: string[]): Promise<{ rows: Record<string, unknown>[] }>
}

/** Run once during provisioning, separately from ordinary access. */
export async function initializeExperimentTable(db: Database) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS clara_experiments (
      owner_id varchar(128) NOT NULL,
      experiment_id varchar(128) NOT NULL,
      trace jsonb NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (owner_id, experiment_id)
    )`)
}

function validateId(value: string) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_:-]{0,127}$/.test(value))
    throw new Error('Invalid Clara owner or experiment ID')
}

/** Trusted server code must authorize access and derive this owner from the session. */
export function experimentsFor(db: Database, owner: string) {
  validateId(owner)

  async function read(id: string): Promise<Trace | null> {
    validateId(id)
    const { rows } = await db.query(
      'SELECT trace FROM clara_experiments WHERE owner_id = $1 AND experiment_id = $2',
      [owner, id],
    )
    return rows[0] ? replay(rows[0].trace) : null
  }

  async function save(id: string, input: unknown): Promise<'created' | 'unchanged'> {
    validateId(id)
    const trace = replay(input)
    const { rows } = await db.query(
      `INSERT INTO clara_experiments (owner_id, experiment_id, trace)
       VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (owner_id, experiment_id) DO NOTHING
       RETURNING experiment_id`,
      [owner, id, JSON.stringify(trace)],
    )
    if (rows.length) return 'created'
    // A new statement sees the competing insert under READ COMMITTED.
    if (!isDeepStrictEqual(trace, await read(id)))
      throw new Error('Experiment ID already used for another trace')
    return 'unchanged'
  }

  return { read, save }
}
