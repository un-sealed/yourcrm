import { describe, expect, test } from "bun:test"
import { z } from "zod"
import { buildOpenApiDocument } from "./document"
import { zodToJsonSchema } from "./zod-to-json-schema"

describe("openapi/zod-to-json-schema", () => {
  test("converts scalars, enums and literals", () => {
    expect(zodToJsonSchema(z.string().min(1).max(1000))).toEqual({
      type: "string",
      minLength: 1,
      maxLength: 1000,
    })
    expect(zodToJsonSchema(z.number().int())).toEqual({ type: "integer" })
    expect(zodToJsonSchema(z.boolean())).toEqual({ type: "boolean" })
    expect(zodToJsonSchema(z.enum(["a", "b"]))).toEqual({ type: "string", enum: ["a", "b"] })
    expect(zodToJsonSchema(z.literal("pong"))).toEqual({ type: "string", const: "pong" })
  })

  test("converts objects with required inference", () => {
    const schema = z.object({ message: z.string(), limit: z.number().optional() })
    expect(zodToJsonSchema(schema)).toEqual({
      type: "object",
      properties: { message: { type: "string" }, limit: { type: "number" } },
      required: ["message"],
    })
  })

  test("converts arrays, nullable and unions", () => {
    expect(zodToJsonSchema(z.array(z.string()))).toEqual({
      type: "array",
      items: { type: "string" },
    })
    expect(zodToJsonSchema(z.string().nullable())).toEqual({
      anyOf: [{ type: "string" }, { type: "null" }],
    })
    expect(zodToJsonSchema(z.union([z.string(), z.number()]))).toEqual({
      anyOf: [{ type: "string" }, { type: "number" }],
    })
  })

  test("unknown shapes and types JSON cannot express degrade to an empty schema", () => {
    expect(zodToJsonSchema(z.unknown())).toEqual({})
    expect(zodToJsonSchema(z.object({ scheduledAt: z.coerce.date() }))).toEqual({
      type: "object",
      properties: { scheduledAt: {} },
      required: ["scheduledAt"],
    })
  })

  test("describes what a client sends, not what the service receives", () => {
    const schema = z.object({
      isActive: z.boolean().default(true),
      currency: z.string().transform((value) => value.toUpperCase()),
    })
    expect(zodToJsonSchema(schema)).toEqual({
      type: "object",
      properties: { isActive: { type: "boolean", default: true }, currency: { type: "string" } },
      required: ["currency"],
    })
  })

  test("a strict object says it takes no other keys", () => {
    expect(zodToJsonSchema(z.object({ name: z.string() }).strict())).toEqual({
      type: "object",
      properties: { name: { type: "string" } },
      required: ["name"],
      additionalProperties: false,
    })
  })

  test("names a format without the regex behind it", () => {
    expect(zodToJsonSchema(z.string().email().max(320))).toEqual({
      type: "string",
      format: "email",
      maxLength: 320,
    })
    expect(zodToJsonSchema(z.string().regex(/^[a-z]+$/))).toEqual({
      type: "string",
      pattern: "^[a-z]+$",
    })
  })

  test("writes a recursive schema out once, with no reference to resolve", () => {
    type Group = { op: "and" | "or"; rules: Group[] }
    const group: z.ZodType<Group> = z.lazy(() =>
      z.object({ op: z.enum(["and", "or"]), rules: z.array(group) }),
    )
    const expected = {
      type: "object",
      properties: {
        op: { type: "string", enum: ["and", "or"] },
        rules: { type: "array", items: {} },
      },
      required: ["op", "rules"],
    }
    expect(zodToJsonSchema(group)).toEqual(expected)
    expect(zodToJsonSchema(z.object({ filter: group.nullish() }))).toEqual({
      type: "object",
      properties: { filter: { anyOf: [expected, { type: "null" }] } },
    })
  })

  test("properties named like schema keywords survive", () => {
    const schema = z.object({ type: z.string(), format: z.string(), pattern: z.string() })
    expect(zodToJsonSchema(schema)).toEqual({
      type: "object",
      properties: {
        type: { type: "string" },
        format: { type: "string" },
        pattern: { type: "string" },
      },
      required: ["type", "format", "pattern"],
    })
  })

  test("the served document has no dangling reference", () => {
    expect(JSON.stringify(buildOpenApiDocument())).not.toContain("$ref")
  })
})

describe("parameters in /openapi.json", () => {
  type Parameter = { name: string; in: string; required: boolean; schema: object }
  const document = buildOpenApiDocument()
  const parametersOf = (path: string, method = "get") =>
    (document.paths[path]?.[method] as { parameters?: Parameter[] } | undefined)?.parameters ?? []

  test("a list says what its query string may hold", () => {
    const parameters = parametersOf("/api/v1/people")
    expect(parameters.map(({ name }) => name)).toContain("cursor")
    expect(parameters.find(({ name }) => name === "limit")).toMatchObject({
      in: "query",
      required: false,
      schema: { type: "integer", minimum: 1 },
    })
  })

  test("so do most lists, without anybody writing it down", () => {
    const lists = Object.keys(document.paths).filter((path) => !path.includes("{"))
    const described = lists.filter((path) =>
      parametersOf(path).some(({ name }) => name === "limit"),
    )
    expect(described.length).toBeGreaterThan(30)
  })

  test("every name in a path is declared, as OpenAPI demands", () => {
    for (const [path, operations] of Object.entries(document.paths)) {
      const names = [...path.matchAll(/\{(\w+)\}/g)].map(([, name]) => name)
      for (const method of Object.keys(operations)) {
        const declared = parametersOf(path, method).filter((parameter) => parameter.in === "path")
        expect(declared.map(({ name }) => name) as unknown[]).toEqual(names)
      }
    }
  })

  test("a path is the address itself, so the server adds nothing to it", () => {
    expect(document.servers).toEqual([{ url: "/" }])
    expect(
      Object.keys(document.paths).filter((path) => !/^\/(api\/v1\/|health$)/.test(path)),
    ).toEqual([])
  })
})
