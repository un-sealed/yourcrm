import { querySchemaOf } from "../lib/validator"
import { moduleRoutes } from "../routes/modules/index"
import { zodToJsonSchema } from "./zod-to-json-schema"

type Routes = ReturnType<(typeof moduleRoutes)[number]["createRoutes"]>["routes"]

/**
 * Assemble `/openapi.json` from the registered module routers. Each module
 * contributes its own `openApiPaths`; this file adds the document shell
 * (info, servers, non-versioned paths) and the parameters, which it reads
 * from the routes themselves.
 */
export function buildOpenApiDocument() {
  const paths: Record<string, Record<string, unknown>> = {
    "/health": { get: { summary: "Liveness + dependency status", operationId: "health" } },
  }
  for (const mod of moduleRoutes) {
    const { routes } = mod.createRoutes()
    for (const [path, operations] of Object.entries(mod.openApiPaths ?? {})) {
      paths[path] = Object.fromEntries(
        Object.entries(operations).map(([method, operation]) => {
          const parameters = [
            ...pathParameters(path),
            ...queryParameters(routes, `/api/v1${mod.path}`, method, path),
          ]
          return [
            method,
            { ...(operation as object), ...(parameters.length > 0 && { parameters }) },
          ]
        }),
      )
    }
  }
  return {
    openapi: "3.1.0",
    info: { title: "Unsealed CRM API", version: "0.1.0" },
    // The paths below are complete, `/api/v1` included.
    servers: [{ url: "/" }],
    paths,
  }
}

function pathParameters(path: string) {
  return [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
    name,
    in: "path",
    required: true,
    schema: { type: "string" },
  }))
}

/** What the query string may hold, from the schema that checks it. */
function queryParameters(routes: Routes, base: string, method: string, path: string) {
  // `/people/:id` in a router is `/people/{id}` here. The names may differ.
  const shapeOf = (route: string) =>
    route.replace(/:\w+(\{[^}]*\})?|\{\w+\}/g, "{}").replace(/(.)\/$/, "$1")
  const schema = routes
    .filter((route) => route.method === method.toUpperCase())
    .filter((route) => shapeOf(base + route.path) === shapeOf(path))
    .map((route) => querySchemaOf(route.handler))
    .find((found) => found !== undefined)
  if (!schema) return []

  const { properties = {}, required = [] } = zodToJsonSchema(schema) as {
    properties?: Record<string, { description?: string }>
    required?: string[]
  }
  return Object.entries(properties).map(([name, { description, ...rest }]) => ({
    name,
    in: "query",
    required: required.includes(name),
    ...(description && { description }),
    schema: rest,
  }))
}
