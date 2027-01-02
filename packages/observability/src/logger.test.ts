import { describe, expect, test } from "bun:test"
import { createLogger, logLevelFromEnv, type LoggerOptions, type LogLevel } from "./logger"

function capture(overrides: Partial<LoggerOptions> = {}) {
  const lines: { line: Record<string, unknown>; level: LogLevel }[] = []
  const options: LoggerOptions = {
    level: "debug",
    fields: { service: "api" },
    write: (line, level) => lines.push({ line: JSON.parse(line), level }),
    ...overrides,
  }
  return { lines, options, logger: createLogger(() => options) }
}

describe("observability/logger", () => {
  test("writes one JSON object per line", () => {
    const { lines, logger } = capture()
    logger.info("http_request", { status: 200, note: "two\nlines" })
    expect(lines).toHaveLength(1)
    const { time, ...rest } = lines[0]!.line
    expect(Number.isNaN(Date.parse(String(time)))).toBe(false)
    expect(rest).toEqual({
      level: "info",
      msg: "http_request",
      service: "api",
      status: 200,
      note: "two\nlines",
    })
  })

  test("drops lines below the level, and follows a later change of it", () => {
    const { lines, options, logger } = capture({ level: "warn" })
    logger.debug("a")
    logger.info("b")
    logger.warn("c")
    logger.error("d")
    options.level = "debug"
    logger.debug("e")
    expect(lines.map(({ line }) => line.msg)).toEqual(["c", "d", "e"])
  })

  test("caller fields cannot replace the fixed ones", () => {
    const { lines, logger } = capture()
    logger.error("real", { level: "info", msg: "fake", service: "other", time: "never" })
    expect(lines[0]!.line).toMatchObject({ level: "error", msg: "real", service: "api" })
    expect(lines[0]!.line.time).not.toBe("never")
  })

  test("scrubs fields", () => {
    const { lines, logger } = capture()
    logger.info("login", { email: "ada@example.com", path: "/verify?token=abc" })
    expect(JSON.stringify(lines)).not.toMatch(/ada@|abc/)
  })

  test("LOG_LEVEL falls back to info", () => {
    expect(logLevelFromEnv("debug")).toBe("debug")
    expect(logLevelFromEnv("loud")).toBe("info")
    expect(logLevelFromEnv("")).toBe("info")
  })
})
