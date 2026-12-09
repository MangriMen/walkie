// The app store (status/model/store.ts) as a Solid signal: the screen redraws what a change touches, nothing else.
import { type Accessor, createMemo, createSignal, onSettled } from 'solid-js'
import type { Store } from '@/features/status'

/** The store's value as a signal, for the life of the calling component. */
export function useStore<T extends object>(store: Store<T>): Accessor<T> {
  const [value, setValue] = createSignal(store.get() as Exclude<T, Function>)

  onSettled(() => {
    setValue(() => store.get()) // a change made before the screen settled

    return store.subscribe(next => setValue(() => next))
  })

  return value
}

/** One part of the value: whatever reads it reruns only when that part changes (===). */
export function select<T, R>(value: Accessor<T>, pick: (v: T) => R): Accessor<R> {
  return createMemo(() => pick(value()))
}
