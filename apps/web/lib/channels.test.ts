import { describe, expect, test } from "bun:test"
import { channelInNav, channelLabel, channelNotice, type ChannelState } from "./channels"

const READY: ChannelState = {
  available: true,
  status: "ready",
  reason: null,
  simulated: false,
  connectable: true,
}
const NOT_OFFERED: ChannelState = {
  available: false,
  status: "not_offered",
  reason: "Calling is not available yet. You can still log your calls.",
  simulated: false,
  connectable: false,
}
const NOT_CONNECTED: ChannelState = {
  available: false,
  status: "not_connected",
  reason: "No email account is connected yet.",
  simulated: false,
  connectable: true,
}

describe("channelInNav", () => {
  test("a channel nobody can use is left out", () => {
    expect(channelInNav(NOT_OFFERED)).toBe(false)
    expect(channelInNav(NOT_CONNECTED)).toBe(false)
  })

  test("nothing shows before the API has answered", () => {
    expect(channelInNav(undefined)).toBe(false)
  })

  test("working, simulated and broken channels stay", () => {
    expect(channelInNav(READY)).toBe(true)
    expect(channelInNav({ ...NOT_CONNECTED, simulated: true })).toBe(true)
    expect(channelInNav({ ...NOT_CONNECTED, status: "connection_error" })).toBe(true)
  })
})

describe("channelLabel", () => {
  test("says so when nobody is really reached", () => {
    expect(channelLabel("Calling", READY)).toBe("Calling")
    expect(channelLabel("Calling", { ...READY, simulated: true })).toBe("Calling (simulated)")
    expect(channelLabel("Calling", undefined)).toBe("Calling")
  })
})

describe("channelNotice", () => {
  test("a working channel needs no words", () => {
    expect(channelNotice("email", READY, true)).toBeNull()
  })

  test("a simulated channel always says so, also when it is connected", () => {
    expect(channelNotice("calling", { ...READY, simulated: true }, true)).toEqual({
      title: "Simulated",
      text: "Calls are simulated on this server. They are written down and nobody is called.",
      action: null,
    })
    const unconnected = channelNotice("calling", { ...NOT_CONNECTED, simulated: true }, false)
    expect(unconnected?.text).toContain("nobody is called")
  })

  test("only somebody who can connect it is sent to Integrations", () => {
    expect(channelNotice("email", NOT_CONNECTED, true)?.action).toBe("Connect a mailbox")
    expect(channelNotice("email", NOT_CONNECTED, false)?.action).toBeNull()
  })

  test("nobody is sent to connect something that does not exist", () => {
    expect(channelNotice("calling", NOT_OFFERED, true)).toEqual({
      title: "Calling is not connected",
      text: "Calling is not available yet. You can still log your calls.",
      action: null,
    })
  })

  test("a broken connection reads differently from a missing one", () => {
    const broken = channelNotice("email", { ...NOT_CONNECTED, status: "connection_error" }, true)
    expect(broken?.title).toBe("Email is not working right now")
    expect(broken?.action).toBe("Check the connection")
  })
})
