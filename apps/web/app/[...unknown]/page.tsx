import { unknownAddress } from "@/lib/server/unknown-address"

/** Every address outside /app that no page claims. It exists so that broken links leave a trace. */
export default async function UnknownAddressPage() {
  await unknownAddress()
}
