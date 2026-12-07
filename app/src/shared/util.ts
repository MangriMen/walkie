/** The message of a caught error, for showing to the user. */
export const errText = (err: unknown) => (err instanceof Error ? err.message : String(err))
