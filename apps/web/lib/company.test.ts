import { describe, expect, test } from "bun:test"
import { COMPANY, legalIsPublic, missingFacts, type Company } from "./company"

function complete(): Company {
  return {
    published: true,
    securityEmail: null,
    facts: Object.fromEntries(
      Object.keys(COMPANY.facts).map((name) => [name, "known"]),
    ) as Company["facts"],
    subprocessors: COMPANY.subprocessors.map((partner) => ({
      ...partner,
      name: "Some company",
      country: "Some country",
    })),
  }
}

describe("web/company", () => {
  test("the legal pages are public only when they are switched on and complete", () => {
    expect(legalIsPublic(complete())).toBe(true)
    expect(legalIsPublic({ ...complete(), published: false })).toBe(false)

    const gap = complete()
    gap.facts.address = null
    expect(missingFacts(gap)).toEqual(["postal address"])
    expect(legalIsPublic(gap)).toBe(false)

    const unnamed = complete()
    unnamed.subprocessors = [{ service: "Hosting", data: "All", name: null, country: "X" }]
    expect(missingFacts(unnamed)).toEqual(["Hosting"])
    expect(legalIsPublic(unnamed)).toBe(false)
  })

  test("nobody can switch the real pages on while something is missing", () => {
    // Otherwise the switch would look on and do nothing.
    if (COMPANY.published) expect(missingFacts()).toEqual([])
  })
})
