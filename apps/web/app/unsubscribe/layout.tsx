import type { Metadata } from "next"
import { NOT_INDEXED } from "@/lib/public-metadata"

export const metadata: Metadata = {
  title: { absolute: "Unsubscribe" },
  description: "Stop receiving these emails.",
  robots: NOT_INDEXED,
}

export default function UnsubscribeLayout({ children }: { children: React.ReactNode }) {
  return children
}
