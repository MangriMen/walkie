// Speech models live in IndexedDB on the phone. The page origin (host:port) is stable in the QR/LAN modes,
// so what was downloaded once survives restarts. (`caches` needs HTTPS, so Cache API is not an option here.)

export type Kind = 'transducer' | 'nemo-transducer' | 'whisper' | 'nemo-ctc' | 'sense-voice' | 'paraformer'

export interface ModelInfo {
  id: string
  lang: string // language code, or 'multi' (Whisper detects the language itself)
  title: string
  note: string // one short line under the title
  bytes: number
  kind: Kind
  /** Hugging Face repo the files come from. */
  repo: string
}

/** Group headings in the picker; a language not listed here is shown by its code. */
export const LANG_NAMES: Record<string, string> = { ru: 'Русский', en: 'English' }

/** Files each model kind needs, in the order the recognizer takes them (+ tokens.txt). */
const ROLES: Record<Kind, string[]> = {
  transducer: ['encoder', 'decoder', 'joiner'],
  'nemo-transducer': ['encoder', 'decoder', 'joiner'],
  whisper: ['encoder', 'decoder'],
  'nemo-ctc': ['model'],
  'sense-voice': ['model'],
  paraformer: ['model'],
}
export const rolesOf = (k: Kind) => [...ROLES[k], 'tokens']

const HF = 'huggingface.co'

/** Ready-made list. Anything else is found with the search in the picker and kept in localStorage. */
export const BUILTIN: ModelInfo[] = [
  {
    id: 'ru-small',
    lang: 'ru',
    title: 'Zipformer small',
    note: 'Fast, no punctuation',
    bytes: 27450004,
    kind: 'transducer',
    repo: 'alphacep/vosk-model-small-ru',
  },
  {
    id: 'vosk-ru',
    lang: 'ru',
    title: 'Zipformer ru',
    note: 'Accurate for its size, no punctuation',
    bytes: 72000000,
    kind: 'transducer',
    repo: 'alphacep/vosk-model-ru',
  },
  {
    id: 'gigaam-v4',
    lang: 'ru',
    title: 'GigaAM v4',
    note: 'Best: punctuation, English words in Latin',
    bytes: 247000000,
    kind: 'nemo-transducer',
    repo: 'csukuangfj/sherpa-onnx-nemo-transducer-punct-giga-am-v4-ru-en-2026-11-28',
  },
  {
    id: 'en-small',
    lang: 'en',
    title: 'Zipformer small',
    note: 'Fast, no punctuation',
    bytes: 28372370,
    kind: 'transducer',
    repo: 'csukuangfj/sherpa-onnx-zipformer-small-en-2023-06-26',
  },
  {
    id: 'whisper-tiny',
    lang: 'multi',
    title: 'Whisper tiny',
    note: 'Any language, punctuation',
    bytes: 103600000,
    kind: 'whisper',
    repo: 'csukuangfj/sherpa-onnx-whisper-tiny',
  },
  {
    id: 'whisper-base',
    lang: 'multi',
    title: 'Whisper base',
    note: 'Any language, better',
    bytes: 160600000,
    kind: 'whisper',
    repo: 'csukuangfj/sherpa-onnx-whisper-base',
  },
  {
    id: 'gigaam-v2-ru',
    lang: 'ru',
    title: 'GigaAM v2 CTC',
    note: 'Accurate, no punctuation',
    bytes: 236500000,
    kind: 'nemo-ctc',
    repo: 'csukuangfj/sherpa-onnx-nemo-ctc-giga-am-v2-russian-2025-04-19',
  },
]

function loadCustom(): ModelInfo[] {
  try {
    const v = JSON.parse(localStorage.getItem('customModels') ?? '[]')

    return Array.isArray(v) ? v.filter(m => m && typeof m.id === 'string' && ROLES[m.kind as Kind]) : []
  } catch {
    return []
  }
}

export const allModels = (): ModelInfo[] => [...BUILTIN, ...loadCustom()]
export const findModel = (id: string | null) => allModels().find(m => m.id === id)

const sameRepo = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/** Adds a model found by search. A repo that is already listed (built-in or added before) is left as it is. */
export function addCustom(m: ModelInfo) {
  if (allModels().some(x => sameRepo(x.repo, m.repo))) {
    return
  }

  const rest = loadCustom().filter(x => x.id !== m.id)

  try {
    localStorage.setItem('customModels', JSON.stringify([...rest, m]))
  } catch {}
}

// Written last: a half-downloaded model never looks installed. (v1 stored files under their original names
// with a '.complete' marker; those installs read as not installed and are cleaned up by the next download.)
const DONE = '.complete2'

function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const req = indexedDB.open('walkie-models', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('files')
    req.onsuccess = () => res(req.result)
    req.onerror = () => rej(req.error)
  })
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db()

  try {
    return await new Promise<T>((res, rej) => {
      const t = d.transaction('files', mode)
      const r = fn(t.objectStore('files'))
      t.oncomplete = () => res(r.result)
      t.onerror = t.onabort = () => rej(t.error)
    })
  } finally {
    d.close()
  }
}

/** A model file: a Blob (older installs: ArrayBuffer; the marker: a string), undefined if missing. */
export const getFile = (id: string, file: string) =>
  tx<Blob | ArrayBuffer | string | undefined>('readonly', s => s.get(`${id}/${file}`))
const putFile = (id: string, file: string, data: Blob | string) => tx('readwrite', s => s.put(data, `${id}/${file}`))
const deleteFile = (id: string, file: string) => tx('readwrite', s => s.delete(`${id}/${file}`))

export async function isInstalled(id: string): Promise<boolean> {
  return (await getFile(id, DONE)) !== undefined
}

/** Frees the space. The marker goes first, so an interrupted delete leaves a model that reads as not installed. */
export async function removeModel(m: ModelInfo): Promise<void> {
  for (const f of [DONE, ...rolesOf(m.kind)]) {
    await deleteFile(m.id, f)
  }

  if (!BUILTIN.some(x => x.id === m.id)) {
    // a model that was only added by search disappears from the list together with its files
    try {
      localStorage.setItem('customModels', JSON.stringify(loadCustom().filter(x => x.id !== m.id)))
    } catch {}
  }
}

// ---- finding models on Hugging Face -----------------------------------------------------------------

export interface Found {
  info: ModelInfo
  urls: Record<string, string>
}

/** Repos whose name matches the query; `sherpa` is added so only models this app can run are listed. */
export async function searchRepos(q: string): Promise<string[]> {
  const query = /sherpa|whisper|zipformer|giga|vosk/i.test(q) ? q : `sherpa ${q}`
  const res = await fetch(`https://${HF}/api/models?limit=25&search=${encodeURIComponent(query)}`)

  if (!res.ok) {
    throw new Error(`search failed (HTTP ${res.status})`)
  }

  const list: { id: string }[] = await res.json()

  return list.map(m => m.id).filter(id => !/streaming/i.test(id)) // streaming models need a different recognizer
}

/**
 * "owner/name", or a link to it: huggingface.co/owner/name or hf.co/owner/name, with or without https://,
 * optionally followed by /tree/main, /blob/..., /resolve/..., ?query or #anchor. Anything else -> null.
 * (An owner has no dots, so "github.com/a/b" is not taken for the owner "github.com".)
 */
export function parseRepo(input: string): string | null {
  const s = input
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^(?:www\.)?(?:huggingface\.co|hf\.co)\//i, '')
  const m = s.match(/^([A-Za-z0-9][\w-]*\/[A-Za-z0-9][\w.-]*)(?:\/(?:tree|blob|resolve)\/\S*)?\/?(?:[?#]\S*)?$/)

  return m ? m[1] : null
}

type Sibling = { rfilename: string; size?: number }

/** The file for each role of a model ('encoder', 'tokens'...); undefined = the repo has none. */
type Files = Record<string, Sibling | undefined>

/** Looks into a repo, decides which kind of model it is and which files to fetch. Throws if it is none we can run. */
export async function resolveRepo(repo: string): Promise<Found> {
  const sibs = await listFiles(repo)
  const name = repo.toLowerCase()

  if (/streaming/.test(name)) {
    throw new Error('streaming models are not supported (use an offline one)')
  }

  const { kind, files } = pickFiles(sibs, name)
  const { urls, bytes } = fileUrls(repo, kind, files)
  // a built-in model found by search (or pasted) is the built-in entry, not a second copy of it
  const builtin = BUILTIN.find(b => sameRepo(b.repo, repo))

  if (builtin) {
    return { info: builtin, urls }
  }

  const [owner, short] = repo.split('/')
  const info: ModelInfo = {
    id: customId(repo),
    lang: guessLang(kind, name),
    title: short.replace(/^sherpa-onnx-/, ''),
    note: owner,
    bytes,
    kind,
    repo,
  }

  return { info, urls }
}

/** The files of a repo, without its test data. */
async function listFiles(repo: string): Promise<Sibling[]> {
  const res = await fetch(`https://${HF}/api/models/${repo}?blobs=true`)

  if (!res.ok) {
    throw new Error(res.status === 404 || res.status === 401 ? 'repo not found (or private)' : `Hugging Face: HTTP ${res.status}`)
  }

  return ((await res.json()).siblings ?? []).filter((s: Sibling) => !/^test|\/test/i.test(s.rfilename))
}

/** Which kind of model the files make (by the roles they cover and the repo name), and the file for each role. */
function pickFiles(sibs: Sibling[], name: string): { kind: Kind; files: Files } {
  const onnx = sibs.filter(s => s.rfilename.endsWith('.onnx'))
  // int8 is smaller and what the phone should run
  const pick = (re: RegExp) =>
    [...onnx]
      .filter(s => re.test(s.rfilename.split('/').pop()!))
      .sort((a, b) => +/int8/.test(b.rfilename) - +/int8/.test(a.rfilename))[0]
  const tokens = sibs.find(s => s.rfilename.endsWith('tokens.txt'))
  const [encoder, decoder, joiner] = [pick(/encoder/), pick(/decoder/), pick(/joiner/)]

  if (encoder && decoder && joiner) {
    return { kind: /nemo/.test(name) ? 'nemo-transducer' : 'transducer', files: { tokens, encoder, decoder, joiner } }
  }

  if (encoder && decoder) {
    return { kind: 'whisper', files: { tokens, encoder, decoder } }
  }

  return { kind: singleFileKind(name), files: { tokens, model: onnx.length === 1 ? onnx[0] : pick(/^model/) } }
}

/** A model in one file: told apart by the repo name. */
function singleFileKind(name: string): Kind {
  if (/sense-?voice/.test(name)) {
    return 'sense-voice'
  }

  return /paraformer/.test(name) ? 'paraformer' : 'nemo-ctc'
}

/** Download URLs per role and the total size. Throws if a role the kind needs has no file. */
function fileUrls(repo: string, kind: Kind, files: Files): { urls: Record<string, string>; bytes: number } {
  const missing = rolesOf(kind).filter(r => !files[r])

  if (missing.length) {
    throw new Error(`not a model this app can run (no ${missing.join(', ')})`)
  }

  const urls: Record<string, string> = {}
  let bytes = 0

  for (const r of rolesOf(kind)) {
    const f = files[r]!
    urls[r] = `https://${HF}/${repo}/resolve/main/${f.rfilename.split('/').map(encodeURIComponent).join('/')}`
    bytes += f.size ?? 0
  }

  return { urls, bytes }
}

/** The language of an added model: Whisper (but an .en one) and SenseVoice are multilingual, others by the repo name. */
function guessLang(kind: Kind, name: string): string {
  if (kind === 'sense-voice' || (kind === 'whisper' && !/\.en\b|-en\b/.test(name))) {
    return 'multi'
  }

  if (/(^|[-_.])ru(ssian)?([-_.]|$)/.test(name)) {
    return 'ru'
  }

  return /(^|[-_.])en(glish)?([-_.]|$)/.test(name) ? 'en' : 'multi'
}

/** Storage id of an added model: unique per repo ("owner--name"), never one of the built-in ids. */
function customId(repo: string): string {
  const id = repo
    .toLowerCase()
    .split('/')
    .map(p => p.replace(/[^a-z0-9.-]+/g, '-'))
    .join('--')

  return BUILTIN.some(b => b.id === id) ? `hf--${id}` : id
}

const FOLD_BYTES = 16 << 20

/**
 * Reads a response body into a Blob. The chunks are folded into the Blob every FOLD_BYTES, so the page never holds
 * more than that in its own memory (a model file is up to a few hundred MB; the browser keeps big Blobs outside the
 * JS heap, and the last `new Blob(allChunks)` would copy the whole file once more).
 */
export async function readToBlob(reader: ReadableStreamDefaultReader<Uint8Array>, onBytes?: (n: number) => void): Promise<Blob> {
  let blob = new Blob()
  let parts: Uint8Array[] = []
  let held = 0

  for (;;) {
    const { done, value } = await reader.read()

    if (done) {
      break
    }

    parts.push(value)
    held += value.length
    onBytes?.(value.length)

    if (held >= FOLD_BYTES) {
      blob = new Blob([blob, ...(parts as BlobPart[])])
      parts = []
      held = 0
    }
  }

  return parts.length ? new Blob([blob, ...(parts as BlobPart[])]) : blob
}

/**
 * Fetch every file of the model and store it as a Blob (the worker reads it back with blob.arrayBuffer()).
 * progress: 0..1. The marker is dropped first and written last; on abort or error the files already written
 * for this model are deleted (best effort: if that fails too, they stay until the next download or delete).
 */
export async function downloadModel(m: ModelInfo, progress: (frac: number) => void, signal?: AbortSignal): Promise<void> {
  await deleteFile(m.id, DONE)

  try {
    const urls = (await resolveRepo(m.repo)).urls

    for (const old of ['.complete', 'encoder.int8.onnx', 'decoder.onnx', 'joiner.int8.onnx', 'tokens.txt']) {
      await deleteFile(m.id, old) // leftovers of the first storage layout
    }

    let done = 0

    for (const role of rolesOf(m.kind)) {
      const res = await fetch(urls[role], { signal })

      if (!res.ok || !res.body) {
        throw new Error(`${role}: not found (HTTP ${res.status})`)
      }

      const blob = await readToBlob(res.body.getReader(), n => {
        done += n
        progress(Math.min(1, done / m.bytes))
      })
      await putFile(m.id, role, blob)
    }

    await putFile(m.id, DONE, '1')
  } catch (err) {
    for (const role of rolesOf(m.kind)) {
      await deleteFile(m.id, role).catch(() => {})
    }

    throw err
  }
}
