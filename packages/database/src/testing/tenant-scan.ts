import ts from "typescript"

/**
 * Finds the database statements in a source file and tells for every table
 * they touch whether the statement is limited to one workspace.
 *
 * A table counts as limited when the WHERE or the JOIN condition compares its
 * own workspace column with something (`eq(deals.workspaceId, id)`, or
 * `workspace_id = ...` in written SQL). Conditions are often built first and
 * used later, so names are followed to where they are declared in the same
 * file: constants, `conditions.push(...)`, and helper functions.
 *
 * It reads the source, it does not run it. What it cannot prove it reports,
 * and the caller decides (see tenant-isolation.test.ts).
 */
export type TableUse = {
  /** `function: operation table`, stable when lines move. */
  key: string
  line: number
  table: string
  scoped: boolean
}

type Operation = "select" | "update" | "delete" | "upsert" | "join" | "sql"

const OPERATIONS: Readonly<Record<string, Operation>> = {
  from: "select",
  update: "update",
  delete: "delete",
  innerJoin: "join",
  leftJoin: "join",
  rightJoin: "join",
  fullJoin: "join",
}

export function scanTableUses(fileName: string, source: string): TableUse[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true)
  const declarations = collectDeclarations(file)
  const uses: TableUse[] = []

  const add = (node: ts.Node, operation: Operation, table: string, scoped: boolean): void => {
    uses.push({
      key: `${functionName(node)}: ${operation} ${table}`,
      line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1,
      table,
      scoped,
    })
  }

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text
      const operation = OPERATIONS[method]
      const [table] = node.arguments
      if (method === "onConflictDoUpdate") {
        const inserted = insertedTable(node)
        // The row it hits is the one with the same target columns.
        const own = node.arguments[0]?.getText().includes(`${inserted}.workspaceId`) ?? false
        add(node, "upsert", inserted, own)
      }
      if (operation && table && isStatement(node, operation)) {
        const name = (ts.isAsExpression(table) ? table.expression : table).getText()
        add(node, operation, name, isScoped(name, chainArguments(node), declarations))
      }
    }
    if (ts.isTaggedTemplateExpression(node) && node.tag.getText() === "sql") {
      for (const { table, alias } of tablesOf(node)) {
        add(node, "sql", table, isScoped(alias ?? table, [node], declarations))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return uses
}

/** Tells a statement from `Array.from(rows)`, `hash.update(text)` or `seen.delete(id)`. */
function isStatement(call: ts.CallExpression, operation: Operation): boolean {
  const receiver = (call.expression as ts.PropertyAccessExpression).expression
  const next = ts.isPropertyAccessExpression(call.parent) ? call.parent.name.text : ""
  if (operation === "update") return next === "set"
  if (operation === "delete") {
    return /^(where|returning)$/.test(next) || /(^|\.)(db|tx)$/.test(receiver.getText())
  }
  return callsBefore(call).some((name) => name.startsWith("select"))
}

/** `["from", "select"]` for the last call of `db.select().from(t).innerJoin(...)`. */
function callsBefore(call: ts.CallExpression): string[] {
  const names: string[] = []
  for (let at: ts.Node = call.expression; ; at = at.expression) {
    if (ts.isPropertyAccessExpression(at)) names.push(at.name.text)
    else if (!ts.isCallExpression(at)) return names.slice(1)
  }
}

/** `t` in `db.insert(t).values(...).onConflictDoUpdate(...)`. */
function insertedTable(call: ts.CallExpression): string {
  for (let at: ts.Node = call; ts.isCallExpression(at) || ts.isPropertyAccessExpression(at); ) {
    const isInsert =
      ts.isCallExpression(at) &&
      ts.isPropertyAccessExpression(at.expression) &&
      at.expression.name.text === "insert"
    if (isInsert) return (at as ts.CallExpression).arguments[0]?.getText() ?? ""
    at = at.expression
  }
  return ""
}

/** The conditions of the whole chain this call belongs to: every where() and join(). */
function chainArguments(call: ts.CallExpression): ts.Expression[] {
  let top: ts.Node = call
  while (
    (ts.isPropertyAccessExpression(top.parent) && top.parent.expression === top) ||
    (ts.isCallExpression(top.parent) && top.parent.expression === top)
  ) {
    top = top.parent
  }
  const found: ts.Expression[] = []
  for (let node: ts.Node = top; ; ) {
    if (ts.isCallExpression(node)) {
      const name = ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : ""
      if (name === "where") found.push(...node.arguments)
      if (OPERATIONS[name] === "join") found.push(...node.arguments.slice(1))
      node = node.expression
    } else if (ts.isPropertyAccessExpression(node)) {
      node = node.expression
    } else {
      return found
    }
  }
}

/**
 * Every value a name can have: its initializer, what is pushed into it, a
 * function's body. Kept per scope, because most functions in a repository
 * have a `conditions` or `where` of their own.
 */
type Declarations = ReadonlyMap<ts.Node, ReadonlyMap<string, ts.Node[]>>

function collectDeclarations(file: ts.SourceFile): Declarations {
  const scopes = new Map<ts.Node, Map<string, ts.Node[]>>()
  const pushes: { name: ts.Identifier; values: readonly ts.Node[] }[] = []
  const declare = (scope: ts.Node, name: string, values: readonly ts.Node[]) => {
    const names = scopes.get(scope) ?? new Map<string, ts.Node[]>()
    names.set(name, [...(names.get(name) ?? []), ...values])
    scopes.set(scope, names)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      declare(scopeOf(node), node.name.text, node.initializer ? [node.initializer] : [])
    } else if (ts.isParameter(node) && ts.isIdentifier(node.name)) {
      // A caller decides the value: known by name, but nothing to look into.
      declare(node.parent, node.name.text, [])
    } else if (ts.isFunctionDeclaration(node) && node.name && node.body) {
      declare(scopeOf(node), node.name.text, [node.body])
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "push" &&
      ts.isIdentifier(node.expression.expression)
    ) {
      pushes.push({ name: node.expression.expression, values: node.arguments })
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  for (const { name, values } of pushes) {
    const scope = declaringScope(name, scopes)
    if (scope) declare(scope, name.text, values)
  }
  return scopes
}

function isScope(node: ts.Node): boolean {
  return ts.isFunctionLike(node) || ts.isBlock(node) || ts.isSourceFile(node)
}

function scopeOf(node: ts.Node): ts.Node {
  let at = node.parent
  while (!isScope(at)) at = at.parent
  return at
}

function declaringScope(name: ts.Identifier, declarations: Declarations): ts.Node | null {
  for (let at: ts.Node | undefined = name; at; at = at.parent) {
    if (declarations.get(at)?.has(name.text)) return at
  }
  return null
}

function isScoped(
  table: string,
  conditions: readonly ts.Node[],
  declarations: Declarations,
): boolean {
  // The workspaces table has no workspace column: its id is the workspace.
  const column = table === "workspaces" ? "workspaces.id" : `${table}.workspaceId`
  const seen = new Set<ts.Node>()
  const compares = (node: ts.Node): boolean => {
    if (seen.has(node)) return false
    seen.add(node)
    if (ts.isCallExpression(node)) {
      // Limits whose row may serve as cursor, not the list. There is no cursor
      // on the first page, and then it is no condition at all.
      if (/^(keyset|settingsKeysetCondition)$/.test(node.expression.getText())) return false
      if (/^(eq|inArray)$/.test(node.expression.getText())) {
        // Compared with something else: a column always equals itself.
        if (node.arguments.filter((argument) => argument.getText() === column).length === 1) {
          return true
        }
      } else if (helperCompares(node, table, column, declarations)) {
        return true
      }
    }
    if (ts.isTaggedTemplateExpression(node) && writtenSqlCompares(table, node.template.getText())) {
      return true
    }
    if (ts.isIdentifier(node) && !isPropertyName(node)) {
      const scope = declaringScope(node, declarations)
      if (scope && declarations.get(scope)?.get(node.text)?.some(compares)) return true
    }
    return ts.forEachChild(node, compares) ?? false
  }
  return conditions.some(compares)
}

/**
 * `scopeOf(deals, id)` or `scopeOf({ workspaceId: deals.workspaceId }, id)`,
 * where the helper compares the workspace column of what it is given.
 */
function helperCompares(
  call: ts.CallExpression,
  table: string,
  column: string,
  declarations: Declarations,
): boolean {
  if (!ts.isIdentifier(call.expression)) return false
  const scope = declaringScope(call.expression, declarations)
  const declared = scope ? declarations.get(scope)?.get(call.expression.text) : undefined
  return (declared ?? []).some((node) => {
    const helper = ts.isFunctionLike(node) ? node : node.parent
    if (!ts.isFunctionLike(helper)) return false
    return call.arguments.some((argument, index) => {
      const given = helper.parameters[index]?.name.getText()
      const passesTable =
        argument.getText() === table ||
        (ts.isObjectLiteralExpression(argument) &&
          argument.properties.some(
            (property) =>
              ts.isPropertyAssignment(property) &&
              property.name.getText() === "workspaceId" &&
              property.initializer.getText() === column,
          ))
      return given !== undefined && passesTable && isScoped(given, [helper], declarations)
    })
  })
}

function isPropertyName(node: ts.Identifier): boolean {
  const { parent } = node
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node)
  )
}

function writtenSqlCompares(table: string, text: string): boolean {
  const name = table.replace(/[^\w]/g, "")
  return new RegExp(
    `(\\$\\{${name}\\.workspaceId\\}|\\b${name}\\.workspace_id|(?<![.\\w])workspace_id)\\s*=`,
  ).test(text)
}

/** Tables named after FROM, JOIN, UPDATE or DELETE FROM in written SQL, with their alias. */
function tablesOf(node: ts.TaggedTemplateExpression): { table: string; alias: string | null }[] {
  const text = node.template.getText().replace(/IS (NOT )?DISTINCT FROM|FOR UPDATE|DO UPDATE/gi, "")
  const pattern =
    /\b(?:FROM|JOIN|UPDATE)\s+(?:\$\{([^}]+)\}|([a-z_]+))(?:\s+(?:AS\s+)?([a-z]\w*))?/g
  return [...text.matchAll(pattern)].map((match) => ({
    table: match[1] ?? match[2] ?? "",
    alias: match[3] ?? null,
  }))
}

function functionName(node: ts.Node): string {
  for (let at: ts.Node | undefined = node; at; at = at.parent) {
    if ((ts.isMethodDeclaration(at) || ts.isFunctionDeclaration(at)) && at.name)
      return at.name.getText()
    if (ts.isVariableDeclaration(at) && at.initializer) {
      if (
        ts.isArrowFunction(at.initializer) ||
        at.parent.parent.parent.kind === ts.SyntaxKind.SourceFile
      ) {
        return at.name.getText()
      }
    }
  }
  return "(top level)"
}
