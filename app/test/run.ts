// Runs every *.test.ts in this folder, one process each (portable: no shell loop). Run: bun test/run.ts
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const dir = fileURLToPath(new URL('.', import.meta.url))
let failed = 0
for (const f of readdirSync(dir)
  .filter(n => n.endsWith('.test.ts'))
  .sort()) {
  const p = Bun.spawnSync(['bun', `${dir}${f}`], { stdout: 'inherit', stderr: 'inherit' })
  if (p.exitCode !== 0) {
    console.log(`FAILED: ${f}`)
    failed++
  }
}
process.exit(failed ? 1 : 0)
