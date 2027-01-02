/**
 * The two things this program needs to know. Desktop programs pass them as
 * environment variables from their own settings file.
 */
export type Settings = {
  /** The MCP address of the CRM, for example https://crm.example.com/mcp. */
  endpoint: URL
  apiKey: string
}

const HOW_TO = "Both are on the page API & webhooks in Unsealed CRM, under AI assistants."

export function readSettings(env: Record<string, string | undefined>): Settings {
  const problems: string[] = []
  const endpoint = endpointOf(env.UNSEALED_CRM_URL?.trim() ?? "", problems)
  const apiKey = env.UNSEALED_CRM_API_KEY?.trim() ?? ""
  if (apiKey === "") {
    problems.push("UNSEALED_CRM_API_KEY is missing. It is the API key to sign in with.")
  } else if (!/^[\x21-\x7e]+$/.test(apiKey)) {
    // `fetch` would refuse it too, and print the key while doing so.
    problems.push("UNSEALED_CRM_API_KEY has characters no API key has. Copy it again.")
  }
  if (!endpoint || problems.length > 0) {
    throw new Error(["Unsealed CRM cannot start:", ...problems, HOW_TO].join("\n- "))
  }
  return { endpoint, apiKey }
}

function endpointOf(address: string, problems: string[]): URL | null {
  if (address === "") {
    problems.push("UNSEALED_CRM_URL is missing. It is the address of your CRM.")
    return null
  }
  const url = URL.canParse(address) ? new URL(address) : null
  if (!url || !["http:", "https:"].includes(url.protocol)) {
    problems.push("UNSEALED_CRM_URL is not an address. It looks like https://crm.example.com/mcp.")
    return null
  }
  if (url.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    problems.push("UNSEALED_CRM_URL has to start with https, or others could read the API key.")
    return null
  }
  // People also copy the address they open in the browser.
  if (url.pathname === "/") url.pathname = "/mcp"
  return url
}
