import type * as React from "react"

/** Notification types without a mapped label ("task_overdue") read as words. */
export function humanize(label: string): string {
  const words = label.replace(/[_.]+/g, " ").trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}
/** One glyph per category family, so the feed scans without reading every badge. */
export function categoryIcon(type: string): React.ReactNode {
  switch (type) {
    case "mention":
      return (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.9 7.9" />
        </>
      )
    case "assignment":
      return (
        <>
          <circle cx="12" cy="8" r="3.5" />
          <path d="M5 20a7 7 0 0 1 14 0" />
        </>
      )
    case "task_reminder":
      return (
        <>
          <circle cx="12" cy="13" r="8" />
          <path d="M12 9v4l2 2M5 3 2 6M22 6l-3-3" />
        </>
      )
    case "deal_stage":
      return <path d="M3 12h4l3 7 4-14 3 7h4" />
    case "sla_escalation":
    case "automation_failure":
    case "integration_failure":
      return (
        <>
          <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
          <path d="M12 9v4M12 17h.01" />
        </>
      )
    case "automation":
    case "ai_approval":
      return (
        <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.5 2.5M15.2 15.2l2.5 2.5M6.3 17.7l2.5-2.5M15.2 8.8l2.5-2.5" />
      )
    default:
      if (/overdue|expir/.test(type)) {
        return (
          <>
            <circle cx="12" cy="13" r="8" />
            <path d="M12 9v4l2 2M5 3 2 6M22 6l-3-3" />
          </>
        )
      }
      return <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0" />
  }
}

/** Which notifications are problems (overdue, failed, escalated) vs news. */
export function categoryTone(type: string): "bad" | "warn" | "plain" {
  if (/failure|escalation/.test(type)) return "bad"
  if (/overdue|reminder|expir/.test(type)) return "warn"
  return "plain"
}

/** "just now", "5m", "3h", "2d", then a short date. */
export function timeAgo(iso: string, now: number = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000))
  if (seconds < 60) return "just now"
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h`
  const days = Math.floor(hours / 24)
  if (days < 7) return `${days}d`
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" })
}
