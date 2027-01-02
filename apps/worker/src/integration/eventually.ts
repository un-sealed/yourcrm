/**
 * Repeat a check until it passes. Work that happens in another process is
 * finished some time later, and a fixed wait is either too short or too long.
 */
export async function eventually<T>(check: () => T | Promise<T>, timeoutMs = 15_000): Promise<T> {
  const giveUpAt = Date.now() + timeoutMs
  for (;;) {
    try {
      return await check()
    } catch (err) {
      if (Date.now() > giveUpAt) throw err
      await Bun.sleep(50)
    }
  }
}
