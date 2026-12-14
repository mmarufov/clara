import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const base = fileURLToPath(new URL('../../../.context/tmp/', import.meta.url))
const bin = fileURLToPath(new URL('../bin/clara.mjs', import.meta.url))
let cwd: string
beforeEach(() => {
  mkdirSync(base, { recursive: true })
  cwd = mkdtempSync(join(base, 'sdk-cli-'))
})
afterEach(() => rmSync(cwd, { recursive: true, force: true }))

function cli(status: number, ...args: string[]) {
  const result = spawnSync(process.execPath, [bin, ...args], { cwd, encoding: 'utf8' })
  const output = result.stdout + result.stderr
  expect(result.status, output).toBe(status)
  return output
}

describe('CLI', () => {
  it('executes the local example, reproduces its failure and verifies the corrected version', () => {
    cli(0, 'init')
    cli(2, 'init')
    expect(cli(1, 'check', '--out', 'failure.json')).toContain('late-commit')
    expect(cli(1, 'replay', 'failure.json')).toContain('Reproduced')
    const path = join(cwd, 'clara.config.ts')
    const fixed = readFileSync(path, 'utf8').replace('deduplicate = false', 'deduplicate = true')
    writeFileSync(path, fixed)
    cli(0, 'check', '--out', 'pass.json')
    cli(0, 'replay', 'pass.json')
    expect(cli(2, 'replay', 'failure.json')).toContain('differs')
  }, 20000)

  it('validates built-in failures and rejects tampering', () => {
    const args = ['check', '--scenario', 'double', '--search']
    expect(cli(1, ...args, '--out', 'trace.json')).toContain('schedules')
    cli(1, 'replay', 'trace.json')
    const path = join(cwd, 'trace.json')
    const trace = JSON.parse(readFileSync(path, 'utf8'))
    trace.bookings.length = 0
    writeFileSync(path, JSON.stringify(trace))
    cli(2, 'replay', 'trace.json')
    cli(0, ...args, '--safe')
    expect(cli(1, ...args, '--decision', 'stop')).toContain('twin')
    cli(0, 'check', '--scenario', 'double', '--decision', 'stop')
    cli(1, 'check', '--scenario', 'double', '--decision', 'stop', '--twin')
    cli(2, 'check', '--scenario', 'late', '--seed', 'NaN')
    cli(2, 'check', '--safe')
  }, 20000)
})
