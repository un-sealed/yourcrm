import { forwardToApi } from "@/lib/server/api-forward"
import { clientAddress } from "@/lib/server/client-address"
import { getWebSettings } from "@/lib/server/settings"

/** `/api/*` on the web server: everything is passed on to the API. See `api-forward.ts`. */
function forward(request: Request): Promise<Response> {
  const settings = getWebSettings()
  return forwardToApi(request, {
    apiUrl: settings.API_URL,
    clientAddress: clientAddress(request.headers, settings.TRUSTED_PROXY_HOPS),
  })
}

export {
  forward as DELETE,
  forward as GET,
  forward as HEAD,
  forward as OPTIONS,
  forward as PATCH,
  forward as POST,
  forward as PUT,
}
