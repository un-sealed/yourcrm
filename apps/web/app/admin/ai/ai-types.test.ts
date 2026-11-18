import { describe, expect, test } from "bun:test"
import { hostOf, modelOptions, presetLabelFor, testStatusOf } from "./ai-types"

describe("settings/ai-types", () => {
  test("hostOf trims a base URL to its host", () => {
    expect(hostOf("https://kiraai.vn/v1")).toBe("kiraai.vn")
    expect(hostOf("http://localhost:11434/v1")).toBe("localhost:11434")
    expect(hostOf("not a url")).toBe("not a url")
  })

  test("presetLabelFor recognises known gateways", () => {
    expect(presetLabelFor("https://kiraai.vn/v1/")).toBe("Kira AI")
    expect(presetLabelFor("https://openrouter.ai/api/v1")).toBe("OpenRouter")
    expect(presetLabelFor("https://example.com/v1")).toBeNull()
  })

  test("testStatusOf reads the last test result", () => {
    expect(testStatusOf({ lastTestOk: true, lastTestMessage: "Answered in 2.9s" })).toEqual({
      tone: "good",
      label: "Works · Answered in 2.9s",
    })
    expect(testStatusOf({ lastTestOk: false, lastTestMessage: "402 quota" }).tone).toBe("bad")
    expect(testStatusOf({ lastTestOk: null, lastTestMessage: null }).label).toBe("Not tested yet")
  })

  test("modelOptions labels free models and can hide paid ones", () => {
    const models = [
      { id: "hy4-flash-free", name: null, free: true },
      { id: "hy3", name: null, free: false },
    ]
    expect(modelOptions(models, false).map((option) => option.label)).toEqual([
      "hy4-flash-free — free",
      "hy3",
    ])
    expect(modelOptions(models, true)).toHaveLength(1)
  })
})
