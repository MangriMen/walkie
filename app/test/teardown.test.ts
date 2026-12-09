// What stops when the page goes away. Run: bun run test from the repo root.
import { expect, test, vi } from 'vitest'

const { createTeardown } = await import('../src/shared/utils/teardown')

test('run: stops everything added, in the order added, once', () => {
  const teardown = createTeardown()
  const stopped: string[] = []

  teardown.add(
    () => stopped.push('mic'),
    () => stopped.push('model'),
  )

  teardown.add(() => stopped.push('glasses'))
  teardown.run()
  teardown.run() // the system exit and beforeunload both come
  expect(stopped).toEqual(['mic', 'model', 'glasses'])
})

test('run: a stop that throws does not skip the later ones', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const teardown = createTeardown()
  const stopped: string[] = []

  teardown.add(
    () => {
      throw new Error('mic busy')
    },
    () => stopped.push('room'),
  )

  expect(() => teardown.run()).not.toThrow()
  expect(stopped).toEqual(['room'])
  expect(log).toHaveBeenCalled()
  log.mockRestore()
})
