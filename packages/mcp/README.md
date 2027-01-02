# `@unsealed-crm/mcp`: the CRM for AI assistants

Tools, permissions, limits and protocol for assistants outside the product
(spec 39-mcp). It knows neither the database nor a web framework.

| Where                                                 | What                                                      |
| ----------------------------------------------------- | --------------------------------------------------------- |
| `packages/mcp`                                        | What an assistant can do, and how the protocol is spoken  |
| `apps/api/src/routes/mcp.ts`                          | Who may come in at `/mcp`: key, website, limits           |
| `apps/api/src/lib/mcp-runtime.ts`                     | The real services behind the tools                        |
| `apps/mcp`                                            | A small program for desktop clients that only speak stdio |
| `apps/web/app/app/api-webhooks` (tab "AI assistants") | How a customer connects one                               |

## Files

- `src/runtime.ts`: `McpRuntime`, the ports the tools may reach. A host fills
  them in.
- `src/tools.ts`: the tools, and the one entry point that checks, runs and
  audits every call.
- `src/records.ts`: record ids in answers, search by name, and the present
  values of a record that is about to be changed.
- `src/changes.ts`: which fields a suggested change may have.
- `src/auth.ts`: turns a caller into the session and context the services want.
- `src/errors.ts`: what a caller is told when something fails.
- `src/server.ts`, `src/http.ts`: the protocol, and its HTTP transport.
- `src/test-runtime.ts`: a small CRM in memory for the tests.

## Tools

All names start with `unsealed_crm_`.

| Tool                                                                           | Does                                               |
| ------------------------------------------------------------------------------ | -------------------------------------------------- |
| `ping`                                                                         | Says who is connected, and with which role         |
| `describe_objects`                                                             | Lists record types, fields and options             |
| `query_records`                                                                | Rows, counts and sums of any record type           |
| `list_people`, `list_companies`, `list_deals`, `list_tasks`, `list_activities` | The same for one type, with less to fill in        |
| `search`                                                                       | Finds records by name, title or email              |
| `propose_create_record`, `propose_update_record`                               | Suggests a change                                  |
| `propose_create_task`                                                          | Suggests a task. Hidden until tasks can be changed |

## Rules

- **Nothing is written.** The `propose_*` tools queue a request that a
  different person approves in the app. `McpGovernancePort` has no method to
  approve or apply, and a policy that applies AI changes by itself does not
  cover outside assistants (`alwaysAsk`).
- **The same rules as for people.** The key's role and the workspace's
  visibility rule decide what a tool sees. Nothing in the arguments can change
  workspace, person or role.
- **One query path.** The reading tools use the report engine, like Wax does.
  No argument ever becomes SQL.
- **The old value comes from the CRM.** A suggestion shows what every changed
  field holds now, read from the record itself. The assistant cannot send its
  own version of it. A record the key may not see and a record that does not
  exist get the same answer.
- **Ids have to lead somewhere.** A company or a person in charge that the
  workspace does not have is refused before anybody is asked to approve it.
- **Every call is audited**, refused ones too: object `mcp_tool`, source `mcp`,
  with the key's id and name.
- **No database.** `src/boundary.test.ts` reads the source text to make sure.

## Limits

| Limit             | Value             | Where                            |
| ----------------- | ----------------- | -------------------------------- |
| Calls per key     | 120 a minute      | `RATE_LIMITS.mcpCall` in the API |
| Requests per key  | 600 a minute      | `RATE_LIMITS.apiKey` in the API  |
| Size of a request | 1 MB              | `DEFAULT_BODY_LIMIT` in the API  |
| Depth of a call   | 20 levels         | `ARGUMENTS_MAX_DEPTH`            |
| Size of an answer | 60,000 characters | `MCP_RESULT_MAX_CHARS`           |

A longer answer is shortened and says so. A call over the limit is a readable
answer with the code `RATE_LIMITED`, and leaves no audit row.

## Protocol

`POST /mcp` with `Authorization: Bearer <key>`. There are no sessions: every
request is complete in itself, so any API process can answer it. The answer is
JSON, or an event stream for clients that prefer one. Other methods get 405. A
request without `Origin` comes from a program and is fine; a website has to be
on the API's list. Refusals use the JSON-RPC format, because clients show its
message to the person who set them up.

A key with the scope `mcp` opens this address and nothing else. Full API keys
(`api`) work here too. Signing in with OAuth does not exist yet.

## Adding a tool

Add it to `createMcpToolset` in `src/tools.ts` with a name, a title, a
description written for a model, an input schema and its access (`read` or
`propose`). It gets its context, permission check, limit and audit row from the
entry point. If it needs something new from the CRM, add a narrow port to
`McpRuntime` and fill it in `apps/api/src/lib/mcp-runtime.ts`.

## Letting assistants change another record type

1. Add an applier for it to `AI_ACTION_APPLIERS` in
   `apps/api/src/routes/modules/ai-governance.ts`. The tools offer the type from
   then on. This is a product decision: it also holds for Wax and for agents.
   Its `read` has to return every field that can be changed, because that is
   the old value people see and the one an undo writes back.
2. Add its schemas to `RULES` in `src/changes.ts`, so that a wrong field is
   refused before a person has to look at it, and its fields that hold an id
   to `REFERENCES`.

## Tests

`bun test` here needs nothing else. The whole way, from the official client to
the tables, is `apps/api/src/integration/mcp.integration.test.ts`:

```
cd apps/api
TEST_DATABASE_URL=postgres://... bun test src/integration/mcp.integration.test.ts
```
