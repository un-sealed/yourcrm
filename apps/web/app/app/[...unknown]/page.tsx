import { notFound } from "next/navigation"

/**
 * Every address under /app that no page claims. Without this route Next would show its
 * site-wide 404, outside the app shell, and people would lose the navigation they need to get
 * back.
 */
export default function UnknownPage() {
  notFound()
}
