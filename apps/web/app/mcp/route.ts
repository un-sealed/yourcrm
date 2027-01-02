/**
 * `/mcp` on the web server: the address for AI assistants, passed on to the API like `/api/*`.
 * The page "API & webhooks" shows this site's own address to connect to, so it has to work
 * without a reverse proxy too.
 */
export { DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT } from "../api/[...path]/route"
