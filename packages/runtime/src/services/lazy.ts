/**
 * One instance per process, built when somebody needs it first. Importing a
 * module must not open a database connection: tests import all of them.
 */
export type LazyService<T> = (() => T) & {
  /** For tests: use this one from now on, or with null build a new one. */
  replace(service: T | null): void
}

export function lazyService<T>(build: () => T): LazyService<T> {
  let current: T | null = null
  return Object.assign(() => (current ??= build()), {
    replace(service: T | null) {
      current = service
    },
  })
}
