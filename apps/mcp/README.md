# `@unsealed-crm/mcp-stdio`: for desktop programs

Some AI programs cannot open an address with a header. They start a local
program and talk to it over stdin and stdout. This is that program: it passes
every message on to `/mcp` of the CRM and the answer back. What an assistant
can do is decided there, not here (see `packages/mcp/README.md`).

Programs that can open an address, such as Claude Code, Cursor and VS Code, do
not need it. In the app, _API & webhooks > AI assistants_ shows how to connect
them.

## Settings

| Variable               | Meaning                                        |
| ---------------------- | ---------------------------------------------- |
| `UNSEALED_CRM_URL`     | The address of the CRM, with or without `/mcp` |
| `UNSEALED_CRM_API_KEY` | A key from _API & webhooks > AI assistants_    |

Both belong in the settings of the desktop program, not in the `.env` of the
server. The address has to start with `https`, except on this computer.

```json
{
  "mcpServers": {
    "unsealed-crm": {
      "command": "node",
      "args": ["/path/to/apps/mcp/dist/index.js"],
      "env": {
        "UNSEALED_CRM_URL": "https://crm.example.com",
        "UNSEALED_CRM_API_KEY": "ucrm_sk_..."
      }
    }
  }
}
```

## Build and run

`bun run build` makes `dist/index.js`, one file without other dependencies. It
runs with Node and with Bun. `bun run dev` starts it from the source.

It writes only protocol messages to stdout. Everything for people goes to
stderr, where desktop programs collect it in their log.

## Files

- `src/settings.ts`: reads and checks the two variables.
- `src/bridge.ts`: passes messages on, and turns a refusal into an answer the
  client shows. It never follows a redirect, so the key stays with the CRM.
- `src/index.ts`: starts both, and ends when stdin closes. A request still
  under way is answered first.
