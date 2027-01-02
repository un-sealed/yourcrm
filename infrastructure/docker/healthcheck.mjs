// Container health check for images without a shell or curl. Runs on Bun and on Node.
//
//   healthcheck.mjs <url> [--or-running <text>]
//
// Exits 0 when the address answers with a success status. With `--or-running`, a port nobody
// listens on also counts as healthy while a process whose command line contains the text is alive.
import { readdirSync, readFileSync } from "node:fs"

const [url, flag, text] = process.argv.slice(2)

try {
  const answer = await fetch(url, { signal: AbortSignal.timeout(4000) })
  if (!answer.ok) console.error(`${url} answered ${answer.status}`)
  process.exit(answer.ok ? 0 : 1)
} catch (error) {
  // Only for a closed port. One that is open and does not answer belongs to a program that hangs.
  const closed = ["ConnectionRefused", "ECONNREFUSED"].includes(error?.code ?? error?.cause?.code)
  if (closed && flag === "--or-running" && isRunning(text)) process.exit(0)
  console.error(`${url} did not answer: ${error instanceof Error ? error.message : error}`)
  process.exit(1)
}

function isRunning(wanted) {
  return readdirSync("/proc").some((pid) => {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) return false
    try {
      return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(wanted)
    } catch {
      return false // The process ended while we were looking.
    }
  })
}
