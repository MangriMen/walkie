// The structure rules of app/src (see apps/app/README.md, "src/"): the layers point one way, another module is reached only
// through its index.ts (a feature has two entries: `@/features/x` and `@/features/x/ui`), a feature has only api/ model/
// lib/ ui/ (and test/), the UI (Solid) stays out of the first entry, and the modules form no cycles. Tests sit next to
// the code (`x.test.ts`) or in a `test/` folder; they follow the layers, but may reach into another module's files.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, normalize, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, test } from 'vitest'

const SRC = fileURLToPath(new URL('.', import.meta.url))
const FEATURE_FOLDERS = new Set(['api', 'model', 'lib', 'ui', 'test'])
const SOURCE = /\.(ts|tsx)$/
// `from '..'`, `import '..'`, `import('..')` and `vi.mock('..')` / `vi.doMock('..')`
const SPECIFIER = /(?:from\s*|import\s*\(?\s*|vi\.(?:do)?[mM]ock\(\s*)['"]([^'"]+)['"]/g

/** The text without comments: a specifier in a comment is not an import. A `//` after `:` or a quote is a URL. */
const stripComments = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(?<![:'"`])\/\/.*$/gm, '')

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const full = join(dir, name)

    return statSync(full).isDirectory() ? walk(full) : [full]
  })
}

const files = walk(SRC)
  .map(f => relative(SRC, f).split(sep).join('/'))
  .filter(f => SOURCE.test(f) && !f.endsWith('.d.ts'))

/** The module of a file: `features/x`, `shared/x`, `app/ui`, `platform/sherpa`; every other file is a module of its own. */
function moduleOf(file: string): string {
  const folder = /^(features|shared)\/([^/]+)\//.exec(file)

  if (folder) {
    return `${folder[1]}/${folder[2]}`
  }

  if (file.startsWith('app/ui/')) {
    return 'app/ui'
  }

  // `x.test.ts` belongs to the module of `x.ts`
  return file.startsWith('platform/sherpa/')
    ? 'platform/sherpa'
    : file.replace(/(\.test)?\.(ts|tsx)$/, '')
}

/** A test file, or a helper in a `test/` folder. */
const isTest = (file: string) => /\.test\.tsx?$/.test(file) || /(^|\/)test\//.test(file)

/** A file of a feature's ui/ folder (the feature's second entry point). */
const isFeatureUi = (file: string) => /^features\/[^/]+\/ui\//.test(file)

function layerOf(file: string): 'app' | 'features' | 'platform' | 'shared' {
  if (file.startsWith('features/')) {
    return 'features'
  }

  if (file.startsWith('platform/')) {
    return 'platform'
  }

  return file.startsWith('shared/') ? 'shared' : 'app'
}

const MAY_IMPORT = {
  app: ['app', 'features', 'platform', 'shared'],
  features: ['features', 'platform', 'shared'],
  platform: ['platform', 'shared'],
  shared: ['shared'],
}

/** The source file a src-relative target stands for (`x`, `x.ts`, `x/index.ts`: `..` and `../ui` are folders), or undefined. */
function resolveTarget(target: string): string | undefined {
  return [
    target,
    `${target}.ts`,
    `${target}.tsx`,
    `${target}/index.ts`,
    `${target}/index.tsx`,
  ].find(f => files.includes(f))
}

/** The module an import target belongs to. */
const moduleOfTarget = (target: string) => moduleOf(resolveTarget(target) ?? `${target}.ts`)

/** What a file imports inside src: the specifier and the src-relative target without extension. */
function localImports(file: string): { spec: string; target: string }[] {
  const text = stripComments(readFileSync(join(SRC, file), 'utf8'))
  const found: { spec: string; target: string }[] = []

  for (const [, spec] of text.matchAll(SPECIFIER)) {
    if (spec.startsWith('@/')) {
      found.push({ spec, target: spec.slice(2) })
    } else if (spec.startsWith('.')) {
      const target = relative(SRC, normalize(join(SRC, dirname(file), spec)))
        .split(sep)
        .join('/')

      found.push({ spec, target })
    }
  }

  return found
}

function layerBreaks(file: string): string[] {
  return localImports(file)
    .filter(({ target }) => !MAY_IMPORT[layerOf(file)].includes(layerOf(target)))
    .map(({ spec }) => `${file} imports ${spec}`)
}

/** `@/features/x`, `@/features/x/ui`, `@/shared/x`, `@/app/ui`: the entry points other modules may import. */
const ENTRY = /^(features\/[^/]+(\/ui)?|shared\/[^/]+|app\/ui)$/

/** What other modules may import from platform/: one file, or the one file of sherpa/ (the recognizer's glue). */
const PLATFORM_ENTRY = /^platform\/(bridge|sherpa\/asr(\.js)?)$/

/** One import of `file` against the module rules; [] = fine. */
function importBreak(file: string, { spec, target }: { spec: string; target: string }): string[] {
  const resolved = resolveTarget(target) ?? `${target}.ts`
  const theirs = moduleOf(resolved)
  const alias = spec.startsWith('@/')

  if (!isTest(file) && isTest(resolved)) {
    return [`${file}: ${spec} (code imports a test)`]
  }

  if (theirs === moduleOf(file)) {
    // inside the module: relative, to a file (not to the module's own index: `.`, `..`, `../ui` are folders), and the
    // non-UI code never reaches the UI
    const toUi = !isFeatureUi(file) && isFeatureUi(resolved)
    // (a test may import the module's index: that is what it tests)
    const toIndex = alias || (!isTest(file) && /(^|\/)index\.tsx?$/.test(resolved))

    return toIndex || toUi ? [`${file}: ${spec}`] : []
  }

  if (!alias) {
    return [`${file}: ${spec} (use @/ across modules)`]
  }

  // a test may reach into another module's files; the rest is for the code
  if (isTest(file)) {
    return []
  }

  // across modules the index only; features are single files for platform/ and app/
  if (/^(features|shared|app\/ui)/.test(target) && !ENTRY.test(target)) {
    return [`${file}: ${spec} (not the index)`]
  }

  // platform/: its own files, no deep paths into a folder other than the listed ones
  if (target.startsWith('platform/') && !PLATFORM_ENTRY.test(target)) {
    return [`${file}: ${spec} (not a platform entry)`]
  }

  // a feature's ui entry belongs to the UI: the app layer or another feature's ui/ may use it
  const uiEntry = /^features\/[^/]+\/ui$/.test(target)

  return uiEntry && layerOf(file) === 'features' && !isFeatureUi(file)
    ? [`${file}: ${spec} (the UI in non-UI code)`]
    : []
}

function importBreaks(file: string): string[] {
  return localImports(file).flatMap(imp => importBreak(file, imp))
}

const FEATURES = [...new Set(files.flatMap(f => /^(features\/[^/]+)\//.exec(f)?.[1] ?? []))]

/** The entry points a feature lacks: `index.ts`, and `ui/index.ts` when it has a ui/ folder. */
function missingEntries(feature: string): string[] {
  const hasUi = files.some(f => f.startsWith(`${feature}/ui/`))
  const entries = [`${feature}/index.ts`, ...(hasUi ? [`${feature}/ui/index.ts`] : [])]

  return entries.filter(e => !files.includes(e))
}

describe('app/src structure', () => {
  test('a feature has index.ts and the folders api, model, lib, ui, nothing else, no nesting', () => {
    const bad = files.filter(f => {
      const m = /^features\/[^/]+\/(.*)$/.exec(f)

      if (!m) {
        return false
      }

      const parts = m[1].split('/')

      return parts.length === 1
        ? m[1] !== 'index.ts'
        : parts.length !== 2 || !FEATURE_FOLDERS.has(parts[0])
    })

    expect(FEATURES.length).toBeGreaterThan(0)
    expect([...bad, ...FEATURES.flatMap(missingEntries)]).toEqual([])
  })

  test('shared is made of modules (a folder with index.ts), not of loose files', () => {
    const loose = files.filter(f => /^shared\/[^/]+$/.test(f))
    const noIndex = [...new Set(files.filter(f => f.startsWith('shared/')).map(moduleOf))].filter(
      m => !files.includes(`${m}/index.ts`),
    )

    expect([...loose, ...noIndex]).toEqual([])
  })

  test('layers point one way: app -> features -> platform, shared', () => {
    expect(files.flatMap(layerBreaks)).toEqual([])
  })

  test('another module is imported through its index.ts only; inside a module imports are relative', () => {
    expect(files.flatMap(importBreaks)).toEqual([])
  })

  test('the features and the shared modules form no cycles', () => {
    const edges = new Map<string, Set<string>>()

    for (const f of files.filter(x => /^(features|shared)\//.test(x) && !isTest(x))) {
      const set = edges.get(moduleOf(f)) ?? new Set<string>()

      edges.set(moduleOf(f), set)

      for (const { target } of localImports(f)) {
        const theirs = moduleOfTarget(target)

        if (/^(features|shared)\//.test(theirs) && theirs !== moduleOf(f)) {
          set.add(theirs)
        }
      }
    }

    const cycles: string[] = []

    function visit(node: string, path: string[]) {
      if (path.includes(node)) {
        cycles.push([...path.slice(path.indexOf(node)), node].join(' -> '))

        return
      }

      for (const next of edges.get(node) ?? []) {
        visit(next, [...path, node])
      }
    }

    for (const node of edges.keys()) {
      visit(node, [])
    }

    expect(cycles).toEqual([])
  })
})
