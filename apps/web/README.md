# `@unsealed-crm/web`: the Next.js app

- App Router: `/`, `/login`, `/signup`, `/onboarding`, `/app/*`, `/admin/*`, plus the public
  pages `/book/*`, `/portal/*` and `/unsubscribe`.
- `lib/api-client.ts` is the only way pages talk to the API (request ids, `{ data }` / `{ error }`
  envelopes, what to do when a session ends). `lib/store.ts` holds Zustand client state; server
  state stays in TanStack Query (`app/providers.tsx`).
- Styling: Tailwind and a CSS-variable theme (`globals.css`, light and dark via next-themes) with
  primitives from `@unsealed-crm/ui`.

## One address for pages and API

Browsers only ever talk to the web app. `app/api/[...path]/route.ts` hands `/api/*` to the API at
`API_URL`, and `proxy.ts` does the same for websockets. The address is read when the server runs,
so one build works everywhere. Rewrites in `next.config.mjs` cannot do that: Next stores their
targets while building.

Settings of the running server, all optional while developing (`lib/server/settings.ts`; a value
that cannot work stops the server at start):

| Variable                                                                                    | Default                 | Meaning                                                       |
| ------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------- |
| `API_URL`                                                                                   | `http://localhost:4000` | Where this server reaches the API. Never sent to a browser.   |
| `APP_URL`                                                                                   | `http://localhost:3000` | Public address. With `https`, browsers must always use https. |
| `STORAGE_ENDPOINT`, `STORAGE_PUBLIC_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_FORCE_PATH_STYLE` | as for the API          | Uploads go straight to storage, so the policy must allow it.  |
| `TRUSTED_PROXY_HOPS`                                                                        | `0`                     | Reverse proxies in front of this server, to find the visitor. |

`NEXT_PUBLIC_API_URL` is only for an API that browsers must reach at an address of its own. It is
fixed while building. Leave it out otherwise. If its host is not the one in `APP_URL`, this server
never receives the session cookie and cannot tell who is signed in. The browser then decides:
signed-out visitors see the empty app for a moment before they get to the sign-in page.

`GET /health` answers 200 while the web server works, and says whether it reaches the API.

## Who may see what

- The layouts of `/app`, `/admin` and `/onboarding` are wrapped in `SignedInOnly`. Without a
  session people go to `/login?next=…` before anything of the page is sent. When the API cannot be
  reached they see an outage page instead, because that says nothing about their session.
- Redirects and 404s only work while nothing has been sent yet. A `loading.tsx` above such a layout
  starts the response with "200 OK", which is why there is none at the root and why unknown `/app`
  addresses live in `app/(unknown)`.
- Anything that follows an address from outside goes through `safeNextPath` (`lib/next-path.ts`).
- Pages must not print records or names on the server. The service worker keeps visited pages on
  the device (`public/sw.js`), and they have to be the same for everyone.

## Security headers

`proxy.ts` sets a Content-Security-Policy with a new nonce for every page view; the rules are in
`lib/server/security-headers.ts`. An inline script needs that nonce
(`(await headers()).get("x-nonce")`). An embed, a font or an upload target on another host has to be
added to the policy, or browsers block it.

## Tests

- `bun run test`: unit tests in `lib/`, `app/` and `components/`.
- `bun run test:e2e`: the browser suite in `e2e/`. It needs the API and the web app running, a
  database filled by `bun run db:seed`, and a build (`bun run build`), because
  `server-settings.spec.ts` starts copies of the built app. Set `PLAYWRIGHT_BASE_URL` when the web
  app is not on port 3000.
