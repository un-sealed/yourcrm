import type { IntegrationConfigField, IntegrationConnection } from "./types"

/**
 * The settings of a provider as a form.
 *
 * The API describes every field (`configFields`), so a new provider needs no
 * page of its own. What is valid is decided by the API when the form is sent;
 * this file only translates between inputs, which hold text, and `config`,
 * which holds numbers and lists too.
 */

export type ConfigValues = Record<string, string>

/** What the inputs start with: the stored setting, else the field's own default. */
export function initialConfigValues(
  fields: readonly IntegrationConfigField[],
  config: Record<string, unknown> | null | undefined,
): ConfigValues {
  const values: ConfigValues = {}
  for (const field of fields) {
    const stored = config ? config[field.name] : field.defaultValue
    values[field.name] = Array.isArray(stored)
      ? stored.map(String).join("\n")
      : stored === undefined || stored === null
        ? ""
        : String(stored)
  }
  return values
}

/** One entry per line; commas work too, because that is how people paste lists. */
function parseList(text: string): string[] {
  return text
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
}

/**
 * The `config` to send. Empty inputs are left out. Stored settings the form
 * has no field for are kept, because the API replaces `config` as a whole.
 */
export function configFromValues(
  fields: readonly IntegrationConfigField[],
  values: ConfigValues,
  stored?: Record<string, unknown> | null,
): Record<string, unknown> {
  const config: Record<string, unknown> = { ...stored }
  for (const field of fields) {
    const text = (values[field.name] ?? "").trim()
    if (field.kind === "list") {
      const entries = parseList(text)
      if (entries.length > 0) config[field.name] = entries
      else delete config[field.name]
    } else if (text === "") {
      delete config[field.name]
    } else {
      config[field.name] = field.kind === "number" ? Number(text) : text
    }
  }
  return config
}

/** Fields whose value differs from what the form started with. */
export function changedFields(
  fields: readonly IntegrationConfigField[],
  before: ConfigValues,
  after: ConfigValues,
): IntegrationConfigField[] {
  return fields.filter(
    (field) => (before[field.name] ?? "").trim() !== (after[field.name] ?? "").trim(),
  )
}

/** A first attempt that was refused keeps its settings. Its secret is never stored. */
export function hasStoredSecret(connection: Pick<IntegrationConnection, "connectedAt">): boolean {
  return Boolean(connection.connectedAt)
}

/**
 * Why the secret has to be entered again, or null when it can stay. The
 * secret goes wherever these settings point, so changing them without
 * knowing it would hand it to somebody else's server.
 */
export function secretNeededBecause(
  connection: Pick<IntegrationConnection, "connectedAt">,
  changed: readonly IntegrationConfigField[],
): string | null {
  if (!hasStoredSecret(connection)) {
    return "Enter it again. It is kept only once the connection has worked."
  }
  const labels = changed.filter((field) => field.bindsSecret).map((field) => field.label)
  if (labels.length === 0) return null
  return `Needed again because you changed: ${labels.join(", ")}.`
}
