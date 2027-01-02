/**
 * What the "AI assistants" tab offers and says, apart from how it looks.
 *
 * The examples follow each program's own documentation. They name the settings of one person's
 * computer, never a file that is shared through a project: the key is in it.
 */

export type RecordVisibility = "own" | "workspace"

export type AssistantAccess = {
  /** The role the key gets. */
  role: "viewer" | "member" | "admin"
  title: string
  description: string
}

/**
 * The keys on offer. An assistant sees what a person with its role would see, so in a workspace
 * where members only see their own records it takes an admin's key to see the rest. That is no
 * risk here: these keys have the scope `mcp`, and with it nobody can do more than suggest.
 */
export function assistantAccessChoices(visibility: RecordVisibility): AssistantAccess[] {
  if (visibility === "workspace") {
    return [
      {
        role: "viewer",
        title: "Read only",
        description: "Looks things up in all records. Cannot suggest changes.",
      },
      {
        role: "member",
        title: "Read and suggest changes",
        description: "Every change waits until a person approves it.",
      },
    ]
  }
  return [
    {
      role: "viewer",
      title: "Read my records",
      description: "Records you own, created or are assigned. Cannot suggest changes.",
    },
    {
      role: "member",
      title: "Read my records and suggest changes",
      description: "The same records. Every change waits until a person approves it.",
    },
    {
      role: "admin",
      title: "Read all records and suggest changes",
      description: "Everything in this workspace. Every change waits until a person approves it.",
    },
  ]
}

export const KEY_PLACEHOLDER = "YOUR_KEY"

/** The name the CRM gets in the other program. */
const SERVER_NAME = "unsealed-crm"

/** `apiUrl` is empty in most installations: then the API answers on the page's own address. */
export function assistantAddress(apiUrl: string, pageOrigin: string): string {
  return `${apiUrl || pageOrigin}/mcp`
}

export type SetupExample = {
  id: "claude-code" | "cursor" | "vscode" | "other"
  program: string
  /** What to do with `code`. */
  instruction: string
  code: string
}

export function setupExamples(address: string, key: string | null): SetupExample[] {
  const authorization = `Bearer ${key ?? KEY_PLACEHOLDER}`
  const headers = { Authorization: authorization }
  return [
    {
      id: "claude-code",
      program: "Claude Code",
      instruction: "Run this in a terminal.",
      code: `claude mcp add --scope user --transport http ${SERVER_NAME} ${address} --header "Authorization: ${authorization}"`,
    },
    {
      id: "cursor",
      program: "Cursor",
      instruction: "Add this to the file .cursor/mcp.json in your home folder.",
      code: json({ mcpServers: { [SERVER_NAME]: { url: address, headers } } }),
    },
    {
      id: "vscode",
      program: "VS Code",
      instruction: "Run the command “MCP: Open User Configuration” and add this.",
      code: json({ servers: { [SERVER_NAME]: { type: "http", url: address, headers } } }),
    },
    {
      id: "other",
      program: "Other",
      instruction:
        "Add an MCP server of the type HTTP, sometimes called Streamable HTTP, with these settings.",
      code: `Address: ${address}\nHeader: Authorization: ${authorization}`,
    },
  ]
}

function json(value: unknown): string {
  return JSON.stringify(value, null, 2)
}
