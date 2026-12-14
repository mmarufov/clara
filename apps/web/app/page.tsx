import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import Playground from './playground'

export default function Page() {
  // Embed the demonstrated service logic at build time without shipping the source tree.
  const engine = readFileSync(resolve(process.cwd(), '../../packages/engine/index.ts'), 'utf8')
  function source(name: string) {
    const block = engine.split('// @example ' + name)[1]?.split('// @end ' + name)
    if (block?.length !== 2) throw Error('Missing engine example: ' + name)
    const lines = block[0].trimEnd().split('\n').slice(1)
    const indent = lines[0].search(/\S/)
    return lines.map((line) => line.slice(indent)).join('\n')
  }
  return <Playground purchase={source('purchase')} race={source('inventory')} />
}
