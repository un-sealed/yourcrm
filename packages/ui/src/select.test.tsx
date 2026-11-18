import { describe, expect, test } from "bun:test"
import * as React from "react"
import { Select, collectSelectOptions, filterSelectOptions, selectedOptionOf } from "./select"

const OPTIONS = [
  { value: "new", label: "New" },
  { value: "won", label: "Won", description: "Closed and signed" },
]

describe("ui/collectSelectOptions", () => {
  test("uses `options` when given", () => {
    expect(collectSelectOptions({ options: OPTIONS }).map((o) => o.label)).toEqual(["New", "Won"])
  })

  test("reads <option> and <optgroup> children, keeping the group", () => {
    const list = collectSelectOptions({
      children: (
        <>
          <option value="a">Alpha</option>
          <optgroup label="Later">
            <option value="b" disabled>
              Beta
            </option>
            {[<option key="c">Gamma</option>]}
          </optgroup>
        </>
      ),
    })
    expect(list).toEqual([
      { value: "a", label: "Alpha", disabled: false, group: undefined },
      { value: "b", label: "Beta", disabled: true, group: "Later" },
      { value: "Gamma", label: "Gamma", disabled: false, group: "Later" },
    ])
  })

  test("the placeholder entry is selectable only like the native one", () => {
    const [free] = collectSelectOptions({ options: OPTIONS, placeholder: "Any", value: "" })
    expect(free).toMatchObject({ value: "", label: "Any", disabled: false, placeholder: true })
    const [required] = collectSelectOptions({
      options: OPTIONS,
      placeholder: "Pick",
      value: "",
      required: true,
    })
    expect(required?.disabled).toBe(true)
  })
})

describe("ui/selectedOptionOf", () => {
  test("matches by value, else falls back to the first enabled option", () => {
    const list = collectSelectOptions({ options: OPTIONS })
    expect(selectedOptionOf(list, "won")?.label).toBe("Won")
    expect(selectedOptionOf(list, "missing")?.label).toBe("New")
  })

  test("shows the placeholder while the value is empty", () => {
    const list = collectSelectOptions({ options: OPTIONS, placeholder: "Pick", value: "" })
    expect(selectedOptionOf(list, "")?.placeholder).toBe(true)
  })
})

describe("ui/filterSelectOptions", () => {
  test("filters by label or description, never keeping the placeholder", () => {
    const list = collectSelectOptions({ options: OPTIONS, placeholder: "Any", value: "" })
    expect(filterSelectOptions(list, "").length).toBe(3)
    expect(filterSelectOptions(list, "signed").map((o) => o.value)).toEqual(["won"])
    expect(filterSelectOptions(list, "zz")).toEqual([])
  })
})

describe("ui/Select", () => {
  test("is a valid element with options or children", () => {
    expect(React.isValidElement(<Select options={OPTIONS} aria-label="Stage" />)).toBe(true)
    expect(
      React.isValidElement(
        <Select aria-label="Stage">
          <option value="new">New</option>
        </Select>,
      ),
    ).toBe(true)
  })
})
