#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js"
import { connectBridge } from "./bridge"
import { readSettings } from "./settings"

/**
 * Connects a desktop program that can only start local programs to the CRM.
 * Programs that can open an address themselves do not need it. See README.md.
 */
const log = (line: string) => console.error(`[unsealed-crm] ${line}`)

try {
  const settings = readSettings(process.env)
  await connectBridge({ ...settings, local: new StdioServerTransport(), log })
  log(`ready, using ${settings.endpoint.href}`)
} catch (err) {
  log(err instanceof Error ? err.message : String(err))
  process.exit(1)
}
