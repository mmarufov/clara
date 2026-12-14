#!/usr/bin/env node
import { existsSync } from 'node:fs'
import { register } from 'tsx/esm/api'

// Also allow the user's own local check to be written in TypeScript.
register()
const source = new URL('../src/cli.ts', import.meta.url)
const { run } = await import(existsSync(source) ? source.href : '../dist/cli.js')
try {
  process.exitCode = await run(process.argv.slice(2))
} catch (error) {
  console.error('clara:', error instanceof Error ? error.message : String(error))
  process.exitCode = 2
}
