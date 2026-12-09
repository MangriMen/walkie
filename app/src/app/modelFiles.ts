// The speech models' files on the phone: which models are here, which are downloading (how far; a download can be
// cancelled), deleting them. The sheet that shows them and the choice of the model: speechSettings.ts.
import { downloadModel, findModel, isInstalled, allModels, removeModel } from '../asr/modelStore'
import { t } from '../shared/i18n'
import { errText } from '../shared/util'

/** The error line of the sheet: a function, so a language change translates it ('' = none). */
export type Note = string | (() => string)

export interface ModelFilesDeps {
  /** Draws the sheet again (the rows, the error line). */
  show(): void
  /** Per chunk only this row's bar and text change; the list is drawn again when the download ends. */
  progress(id: string, fraction: number): void
  /** Sets the error line ('' clears it); show() follows. */
  note(note: Note): void
  /** The files of this model are here now. */
  arrived(id: string): void
  /** The files of this model were deleted. */
  gone(id: string): void
}

export interface ModelFiles {
  /** Whether the model's files are on the phone. */
  has(id: string): boolean
  /** How far its download is (0..1), null = not downloading. */
  progress(id: string): number | null
  download(id: string): Promise<void>
  cancel(id: string): void
  remove(id: string): Promise<void>
  /** At startup: finds out which models are already on the phone. */
  findInstalled(): Promise<void>
}

export function createModelFiles(d: ModelFilesDeps): ModelFiles {
  const installed = new Set<string>()
  const downloads = new Map<string, { fraction: number; ac: AbortController }>() // fraction: 0..1

  async function download(id: string) {
    const m = findModel(id)

    if (!m || downloads.has(id)) {
      return
    }

    d.note('')
    const dl = { fraction: 0, ac: new AbortController() }
    downloads.set(id, dl)
    d.show()

    const chunk = (fraction: number) => {
      dl.fraction = fraction
      d.progress(id, fraction)
    }

    try {
      await downloadModel(m, chunk, dl.ac.signal)
      installed.add(id)
      d.arrived(id)
    } catch (err) {
      if (!dl.ac.signal.aborted) {
        d.note(() => t('downloadFailed', { err: errText(err) }))
      }
    }

    downloads.delete(id)
    d.show()
  }

  async function remove(id: string) {
    const m = findModel(id)

    if (!m) {
      return
    }

    try {
      await removeModel(m)
      installed.delete(id)
      d.note('')
      d.gone(id)
    } catch (err) {
      d.note(() => t('deleteFailed', { err: errText(err) }))
    }

    d.show()
  }

  return {
    has: id => installed.has(id),
    progress: id => downloads.get(id)?.fraction ?? null,
    download,
    cancel: id => downloads.get(id)?.ac.abort(),
    remove,

    async findInstalled() {
      await Promise.all(
        allModels().map(async m => {
          if (await isInstalled(m.id)) {
            installed.add(m.id)
          }
        }),
      )
    },
  }
}
