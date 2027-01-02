import type { Metadata } from "next"
import { NOT_INDEXED } from "@/lib/public-metadata"

/** Booking pages are for the people who got the link. Our name does not belong in their title. */
export const metadata: Metadata = {
  title: { absolute: "Book a time" },
  description: "Choose a time that suits you.",
  robots: NOT_INDEXED,
}

export default function BookingLayout({ children }: { children: React.ReactNode }) {
  return children
}
