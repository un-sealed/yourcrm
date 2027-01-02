import { afterEach, describe, expect, test } from "bun:test"
import {
  channelSize,
  joinChannel,
  publishToChannel,
  resetRealtimeHub,
  userChannel,
  type RealtimeClient,
} from "./hub"

function fakeClient() {
  const received: string[] = []
  const client: RealtimeClient = { send: (data) => received.push(data), close: () => {} }
  return { client, received }
}

describe("realtime/hub", () => {
  afterEach(() => {
    resetRealtimeHub()
  })

  test("a channel is one person in one workspace", () => {
    const channels = [
      userChannel("ws_1", "u_1"),
      userChannel("ws_1", "u_2"),
      userChannel("ws_2", "u_1"),
    ]
    expect(new Set(channels).size).toBe(3)
  })

  test("publish fans out to every subscriber on the channel, JSON-encoded", () => {
    const a = fakeClient()
    const b = fakeClient()
    joinChannel(userChannel("ws_1", "u_1"), a.client)
    joinChannel(userChannel("ws_1", "u_1"), b.client)
    publishToChannel(userChannel("ws_1", "u_1"), { type: "notification.created", entityId: "n1" })
    expect(a.received).toEqual([JSON.stringify({ type: "notification.created", entityId: "n1" })])
    expect(b.received).toEqual(a.received)
  })

  test("publish never crosses channels", () => {
    const a = fakeClient()
    joinChannel(userChannel("ws_1", "u_1"), a.client)
    publishToChannel(userChannel("ws_1", "u_2"), { type: "notification.created" })
    expect(a.received).toEqual([])
  })

  test("unsubscribe stops further delivery and empties the channel", () => {
    const a = fakeClient()
    const leave = joinChannel(userChannel("ws_1", "u_1"), a.client)
    expect(channelSize(userChannel("ws_1", "u_1"))).toBe(1)
    leave()
    expect(channelSize(userChannel("ws_1", "u_1"))).toBe(0)
    publishToChannel(userChannel("ws_1", "u_1"), { type: "notification.created" })
    expect(a.received).toEqual([])
  })

  test("a throwing subscriber does not block delivery to the others", () => {
    const broken: RealtimeClient = {
      send: () => {
        throw new Error("socket closed")
      },
      close: () => {},
    }
    const ok = fakeClient()
    joinChannel(userChannel("ws_1", "u_1"), broken)
    joinChannel(userChannel("ws_1", "u_1"), ok.client)
    expect(() => publishToChannel(userChannel("ws_1", "u_1"), { type: "x" })).not.toThrow()
    expect(ok.received).toHaveLength(1)
  })

  test("publishing to an unknown channel is a no-op", () => {
    expect(() => publishToChannel("workspace:missing", {})).not.toThrow()
  })
})
