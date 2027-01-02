# `@unsealed-crm/integrations`

The connector framework's **provider SDK**: the typed `IntegrationProvider`
contract every third-party adapter implements, and the registry providers
register themselves into. Nothing here — or anywhere else in the framework —
hardcodes a vendor list.

Spec: `docs/unsealed-crm-agent-spec-pack/31-integrations.md`. Migration `0180`.

## Where the framework lives

| Concern                                                                              | Location                                                       |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------- |
| Provider contract, registry, capabilities                                            | `packages/integrations/src/`                                   |
| Connection lifecycle, permissions, events, audit, webhook verification + idempotency | `packages/crm/src/integrations/`                               |
| Tables, AES-256-GCM credential encryption at rest                                    | `packages/database/src/{schema,repositories}/integrations*`    |
| The providers                                                                        | next to their module, e.g. `packages/crm/src/email/providers/` |
| Admin routes + public webhook endpoint                                               | `apps/api/src/routes/modules/integrations.ts`                  |
| Catalogue UI                                                                         | `apps/web/app/app/integrations/`                               |

## Writing a provider

```ts
import { z } from "zod"
import { defineIntegrationProvider, IntegrationProviderError } from "@unsealed-crm/integrations"

export const acmeProvider = defineIntegrationProvider({
  id: "acme",
  displayName: "Acme Mail",
  category: "email",
  capabilities: ["email.send"],
  authKind: "api_key",
  configSchema: z.object({ fromAddress: z.string().email() }),
  configFields: [{ name: "fromAddress", label: "Send from", kind: "email", required: true }],
  secretLabel: "API key",
  webhook: {
    scheme: "svix",
    extractEventType: (payload) => readType(payload),
    handle: async (delivery) => ({ status: "processed", eventType: delivery.eventType }),
  },
  connect: async ({ secret }) => {
    const account = await whoami(secret)
    if (!account) throw new IntegrationProviderError("Acme did not accept this API key.")
    return { externalAccountId: account.id }
  },
  disconnect: async () => undefined,
  healthCheck: async ({ secret }) =>
    (await whoami(secret))
      ? { status: "connected" }
      : { status: "error", message: "Acme did not accept this API key." },
})
```

Register it in the composition root of the module, for email
`apps/api/src/routes/modules/email.ts`. The catalogue shows whatever is
registered.

Rules for adapter authors:

- **Never touch credentials directly.** The framework decrypts and hands you
  `secret` for the duration of a hook call. Do not persist, log or echo it.
- **Never verify signatures yourself.** Declare `webhook.signatureHeader` /
  `algorithm` / `signaturePrefix`, or `scheme: "svix"`; the framework verifies
  in constant time against the connection's stored secret before `handle()` is
  called.
- **`handle()` may be called more than once** for a delivery that previously
  failed. Be idempotent.
- **Verify for real.** `connect()` and `healthCheck()` must ask the vendor. A
  connection that says "connected" and cannot send is worse than an error.
- **Write for people.** Throw `IntegrationProviderError` with one plain
  sentence an admin can act on; it is shown as it is.
- **Mark what only pretends.** A provider that delivers nothing sets
  `simulated: true`. The process-wide registry leaves it out in production.
- **Mark what the secret is sent to.** A config field such as a server host
  sets `bindsSecret: true`, so that changing it needs the secret again.
- **No module-scope side effects** beyond registration: hooks must not do
  network or database work until they are called.

## Credential storage

Secrets are sealed with AES-256-GCM (key derived from `ENCRYPTION_KEY` via
HKDF-SHA256) in `packages/database/src/repositories/integrations-repository.ts`
before they reach SQL. The only path back to plaintext is
`readCredentialSecret()`, used by the domain service to feed a provider hook.
Every API response carries a masked hint (`sk-…4f2a`) and nothing more.

The hint is stored readable. That is fine for a random key, but of a password
it would be most of it, so a provider whose secret is one sets
`secretIsPassword` and its hint is only dots.

Connecting, changing and checking a connection log in at a server the caller
names, so the API allows each person 30 of them in ten minutes
(`connectionCheck` in `apps/api/src/lib/rate-limit.ts`).

## Not in P0

OAuth. `authKind: "oauth2"` and the `oauth_tokens` credential kind exist so the
contract and storage are shaped for it, and the domain service rejects OAuth
connects with `NOT_IMPLEMENTED`. The step-by-step extension point is documented
at the bottom of `src/provider.ts`.
