import { unknownAddress } from "@/lib/server/unknown-address"

/**
 * Every address under /app that no page claims: a 404 inside the app shell, so people keep the
 * navigation they need to get back.
 *
 * It lives in a route group of its own because of `app/app/loading.tsx`. Next starts sending a
 * page as soon as it has a loading state to show, and with it the status: inside that folder
 * this page would say "not found" with a 200.
 */
export default async function UnknownPage() {
  await unknownAddress()
}
