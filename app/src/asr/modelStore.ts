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
export const LANG_NAMES: Record<string, string> = { ru: 'Русский', en: 'English', multi: 'Many languages' }
/** Short label on the speech chip. */
export const langLabel = (m: Pick<ModelInfo, 'lang'>) => (m.lang === 'multi' ? 'AUTO' : m.lang.toUpperCase())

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
  { id: 'ru-small', lang: 'ru', title: 'Zipformer small', note: 'Fast, no punctuation · Hugging Face', bytes: 27450004, kind: 'transducer', repo: 'alphacep/vosk-model-small-ru' },
  { id: 'vosk-ru', lang: 'ru', title: 'Zipformer ru', note: 'Accurate for its size, no punctuation · Hugging Face', bytes: 72000000, kind: 'transducer', repo: 'alphacep/vosk-model-ru' },
  { id: 'gigaam-v4', lang: 'ru', title: 'GigaAM v4', note: 'Best: punctuation, English words in Latin · Hugging Face', bytes: 247000000, kind: 'nemo-transducer', repo: 'csukuangfj/sherpa-onnx-nemo-transducer-punct-giga-am-v4-ru-en-2026-11-28' },
  { id: 'en-small', lang: 'en', title: 'Zipformer small', note: 'Fast, no punctuation · Hugging Face', bytes: 28372370, kind: 'transducer', repo: 'csukuangfj/sherpa-onnx-zipformer-small-en-2023-06-26' },
  { id: 'whisper-tiny', lang: 'multi', title: 'Whisper tiny', note: 'Any language, punctuation · Hugging Face', bytes: 103600000, kind: 'whisper', repo: 'csukuangfj/sherpa-onnx-whisper-tiny' },
  { id: 'whisper-base', lang: 'multi', title: 'Whisper base', note: 'Any language, better · Hugging Face', bytes: 160600000, kind: 'whisper', repo: 'csukuangfj/sherpa-onnx-whisper-base' },
  { id: 'gigaam-v2-ru', lang: 'ru', title: 'GigaAM v2 CTC', note: 'Accurate, no punctuation · Hugging Face', bytes: 236500000, kind: 'nemo-ctc', repo: 'csukuangfj/sherpa-onnx-nemo-ctc-giga-am-v2-russian-2025-04-19' },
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

export function addCustom(m: ModelInfo) {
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

export const getFile = (id: string, file: string) => tx<ArrayBuffer | undefined>('readonly', s => s.get(`${id}/${file}`))
const putFile = (id: string, file: string, data: ArrayBuffer | string) => tx('readwrite', s => s.put(data, `${id}/${file}`))

export async function isInstalled(id: string): Promise<boolean> {
  return (await getFile(id, DONE)) !== undefined
}

/** Frees the space. The marker goes first, so an interrupted delete leaves a model that reads as not installed. */
export async function removeModel(m: ModelInfo): Promise<void> {
  for (const f of [DONE, ...rolesOf(m.kind)]) await tx('readwrite', s => s.delete(`${m.id}/${f}`))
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
  if (!res.ok) throw new Error(`search failed (HTTP ${res.status})`)
  const list: { id: string }[] = await res.json()
  return list.map(m => m.id).filter(id => !/streaming/i.test(id)) // streaming models need a different recognizer
}

/** "owner/name" or a huggingface.co link -> "owner/name". */
export function parseRepo(input: string): string | null {
  const m = input.trim().match(/^(?:https?:\/\/huggingface\.co\/)?([\w.-]+\/[\w.-]+)/)
  return m ? m[1] : null
}

type Sibling = { rfilename: string; size?: number }

/** Looks into a repo, decides which kind of model it is and which files to fetch. Throws if it is none we can run. */
export async function resolveRepo(repo: string): Promise<Found> {
  const res = await fetch(`https://${HF}/api/models/${repo}?blobs=true`)
  if (!res.ok) throw new Error(res.status === 404 || res.status === 401 ? 'repo not found (or private)' : `Hugging Face: HTTP ${res.status}`)
  const sibs: Sibling[] = ((await res.json()).siblings ?? []).filter((s: Sibling) => !/^test|\/test/i.test(s.rfilename))
  const onnx = sibs.filter(s => s.rfilename.endsWith('.onnx'))
  // int8 is smaller and what the phone should run
  const pick = (re: RegExp) => [...onnx].filter(s => re.test(s.rfilename.split('/').pop()!)).sort((a, b) => +/int8/.test(b.rfilename) - +/int8/.test(a.rfilename))[0]
  const tokens = sibs.find(s => /tokens\.txt$/.test(s.rfilename))
  const [enc, dec, join] = [pick(/encoder/), pick(/decoder/), pick(/joiner/)]
  const name = repo.toLowerCase()
  if (/streaming/.test(name)) throw new Error('streaming models are not supported (use an offline one)')
  let kind: Kind
  const files: Record<string, Sibling | undefined> = { tokens }
  if (enc && dec && join) {
    kind = /nemo/.test(name) ? 'nemo-transducer' : 'transducer'
    Object.assign(files, { encoder: enc, decoder: dec, joiner: join })
  } else if (enc && dec) {
    kind = 'whisper'
    Object.assign(files, { encoder: enc, decoder: dec })
  } else {
    const model = onnx.length === 1 ? onnx[0] : pick(/^model/)
    kind = /sense-?voice/.test(name) ? 'sense-voice' : /paraformer/.test(name) ? 'paraformer' : 'nemo-ctc'
    Object.assign(files, { model })
  }
  const missing = rolesOf(kind).filter(r => !files[r])
  if (missing.length) throw new Error(`not a model this app can run (no ${missing.join(', ')})`)
  const urls: Record<string, string> = {}
  let bytes = 0
  for (const r of rolesOf(kind)) {
    const f = files[r]!
    urls[r] = `https://${HF}/${repo}/resolve/main/${f.rfilename.split('/').map(encodeURIComponent).join('/')}`
    bytes += f.size ?? 0
  }
  const short = repo.split('/')[1]
  const multi = kind === 'whisper' && !/\.en\b|-en\b/.test(name)
  const lang = multi || kind === 'sense-voice' ? 'multi' : /(^|[-_.])ru(ssian)?([-_.]|$)/.test(name) ? 'ru' : /(^|[-_.])en(glish)?([-_.]|$)/.test(name) ? 'en' : 'multi'
  const info: ModelInfo = { id: short.toLowerCase().replace(/[^a-z0-9.-]+/g, '-'), lang, title: short.replace(/^sherpa-onnx-/, ''), note: `${repo.split('/')[0]} · Hugging Face`, bytes, kind, repo }
  return { info, urls }
}

/** Fetch every file of the model and store it. progress: 0..1. */
export async function downloadModel(m: ModelInfo, progress: (frac: number) => void, signal?: AbortSignal): Promise<void> {
  const urls = (await resolveRepo(m.repo)).urls
  for (const old of ['.complete', 'encoder.int8.onnx', 'decoder.onnx', 'joiner.int8.onnx', 'tokens.txt']) await tx('readwrite', s => s.delete(`${m.id}/${old}`)) // leftovers of the first storage layout
  let done = 0
  for (const role of rolesOf(m.kind)) {
    const res = await fetch(urls[role], { signal })
    if (!res.ok || !res.body) throw new Error(`${role}: not found (HTTP ${res.status})`)
    const parts: Uint8Array[] = []
    const reader = res.body.getReader()
    for (;;) {
      const { done: end, value } = await reader.read()
      if (end) break
      parts.push(value)
      done += value.length
      progress(Math.min(1, done / m.bytes))
    }
    await putFile(m.id, role, await new Blob(parts as BlobPart[]).arrayBuffer())
  }
  await putFile(m.id, DONE, '1')
}
