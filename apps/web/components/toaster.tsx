"use client"

import { useEffect } from "react"
import { StoreToaster, toastStore } from "@unsealed-crm/ui"

/** Time to read two lines. Bad news gets twice as long. */
const READ_MS = 6_000

/** Shows what pages say with `toast()`, and takes each message away again. */
export function Toaster() {
  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    const plan = () => {
      for (const { id, tone, duration } of toastStore.getSnapshot()) {
        // With a duration of its own it leaves by itself.
        if (typeof duration === "number" || timers.has(id)) continue
        const leave = () => {
          timers.delete(id)
          toastStore.dismiss(id)
        }
        timers.set(id, setTimeout(leave, tone === "error" ? READ_MS * 2 : READ_MS))
      }
    }
    plan()
    const unsubscribe = toastStore.subscribe(plan)
    return () => {
      unsubscribe()
      for (const timer of timers.values()) clearTimeout(timer)
    }
  }, [])
  return <StoreToaster />
}
