import { describe, expect, test } from "bun:test"
import { describeWaxUsage, waxNotice, type WaxUsage } from "./wax"

function usage(overrides: Partial<WaxUsage> = {}): WaxUsage {
  return {
    usedTokens: 12_400,
    limitTokens: 100_000,
    remainingTokens: 87_600,
    exhausted: false,
    periodStart: "2027-01-01T00:00:00.000Z",
    resetsAt: "2027-02-01T00:00:00.000Z",
    ...overrides,
  }
}

describe("wax/not set up", () => {
  test("only somebody who can connect a provider is sent to do it", () => {
    expect(waxNotice(true).action).toBe("Set up Wax")
    expect(waxNotice(false).action).toBeNull()
    expect(waxNotice(false).text).not.toContain("provider")
  })
})

describe("wax/allowance", () => {
  test("says how much is gone and when it starts again", () => {
    expect(describeWaxUsage(usage())).toEqual({
      percent: 12,
      headline: "12% used this month",
      detail: "12,400 of 100,000 tokens. It starts again on 1 February.",
    })
  })

  test("without a limit there is no share of anything", () => {
    expect(describeWaxUsage(usage({ limitTokens: null, remainingTokens: null }))).toEqual({
      percent: null,
      headline: "12,400 tokens used this month",
      detail: "Your workspace has no limit.",
    })
  })

  test("rounding never claims nothing or everything", () => {
    const percent = (usedTokens: number) => describeWaxUsage(usage({ usedTokens })).percent
    expect(percent(0)).toBe(0)
    expect(percent(1)).toBe(1)
    expect(percent(99_999)).toBe(99)
  })

  test("a used-up allowance says so", () => {
    const spent = describeWaxUsage(usage({ usedTokens: 100_500, exhausted: true }))
    expect(spent.percent).toBe(100)
    expect(spent.headline).toBe("All used for this month")
  })
})
