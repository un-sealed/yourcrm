import type {
  FilterCondition,
  FilterFieldDef,
  FilterNode,
  FilterOperator,
  FilterTree,
} from "@unsealed-crm/ui"
import { optionValuesOf, type CustomObjectFieldDef } from "../custom-objects/types"
import {
  describeActionProblem,
  type WorkflowAction,
  type WorkflowCatalogue,
  type WorkflowTrigger,
  type WorkflowTriggerField,
} from "./types"

/**
 * What the builder can do with the fields of an event: conditions compare
 * them, actions write them or put them into a text.
 *
 * The server says which fields a trigger has. Only the ones people made
 * themselves, in custom objects and forms, are added here.
 */

export type Choice = { value: string; label: string }

/** A field of an event. Some can only be asked a few things. */
export type TriggerField = WorkflowTriggerField & { operators?: FilterOperator[] }

/** A question as `GET /api/v1/forms/:id` returns it. */
export type FormQuestion = {
  id: string
  label: string
  fieldType: string
  options: string[] | null
}

const YES_NO: Choice[] = [
  { value: "true", label: "Yes" },
  { value: "false", label: "No" },
]
const ONLY_EMPTY: FilterOperator[] = ["isEmpty", "isNotEmpty"]
const LIST_OPERATORS: FilterOperator[] = ["contains", ...ONLY_EMPTY]

/** What every event says about itself. No longer offered, but saved conditions use it. */
const EVENT_FIELDS: Readonly<Record<string, string>> = {
  "event.name": "Event",
  "event.entityType": "Record type",
  "event.entityId": "Record id",
  "event.actorType": "Changed by",
  "event.actorId": "Changed by (id)",
}

function madeField(name: string, label: string, kind: string, options: Choice[]): TriggerField {
  if (kind === "number" || kind === "date") return { name, label, type: kind }
  if (kind === "boolean" || kind === "checkbox") {
    return { name, label, type: "select", options: YES_NO }
  }
  if (options.length === 0) return { name, label, type: "text" }
  return kind === "multiselect"
    ? { name, label, type: "select", options, operators: LIST_OPERATORS }
    : { name, label, type: "select", options }
}

/** The fields of a custom object, as an event of its records carries them. */
export function fieldsOfCustomObject(
  object: string,
  fields: readonly CustomObjectFieldDef[],
): TriggerField[] {
  return fields.map((field) =>
    madeField(
      `fieldValues.${field.key}`,
      `${field.label} (${object})`,
      field.fieldType,
      optionValuesOf(field),
    ),
  )
}

/** The questions of a form. Its answers are stored by the id of the question. */
export function fieldsOfForm(form: string, questions: readonly FormQuestion[]): TriggerField[] {
  return questions.map(({ id, label, fieldType, options }) =>
    madeField(
      `values.${id}`,
      `${label} (${form})`,
      fieldType,
      (options ?? []).map((option) => ({ value: option, label: option })),
    ),
  )
}

function toFilterField(field: TriggerField, people: Choice[]): FilterFieldDef {
  const { name, label, type, options, operators } = field
  if (type === "user" && people.length > 0) return { name, label, type: "select", options: people }
  // Nobody can type an id, but whether there is one is a fair question.
  if (type === "user" || type === "record") {
    return { name, label, type: "text", operators: ONLY_EMPTY }
  }
  return {
    name,
    label,
    type,
    ...(options !== undefined && { options }),
    ...(operators !== undefined && { operators }),
  }
}

/** Fields a condition may test, with the record before the change where there is one. */
export function toConditionFields(
  trigger: WorkflowTrigger | undefined,
  fields: readonly TriggerField[],
  people: Choice[] = [],
): FilterFieldDef[] {
  const now = fields.map((field) => toFilterField(field, people))
  if (trigger?.hasBefore !== true) return now
  const before = now.map((field) => ({
    ...field,
    name: `before.${field.name}`,
    label: `${field.label} (before)`,
  }))
  return [...now, ...before]
}

function conditionsIn(node: FilterNode): FilterCondition[] {
  return node.type === "condition" ? [node] : node.children.flatMap(conditionsIn)
}

const isOffered = (fields: readonly FilterFieldDef[], name: string): boolean =>
  fields.some((field) => field.name === name || `after.${field.name}` === name) ||
  name in EVENT_FIELDS

/**
 * A saved condition can use a field that is not on the list, or name somebody
 * who has left. It stays visible as what it is: otherwise the builder would
 * show the first field of its list in its place.
 */
export function withSavedConditions(
  fields: readonly FilterFieldDef[],
  tree: FilterTree | null,
): FilterFieldDef[] {
  const shown = fields.map((field) => ({ ...field }))
  for (const { field: name, value } of tree === null ? [] : conditionsIn(tree)) {
    if (name === "") continue
    let field = shown.find((candidate) => candidate.name === name)
    if (field === undefined) {
      const now = shown.find((candidate) => `after.${candidate.name}` === name)
      const label = EVENT_FIELDS[name] ?? `${name} (not in this event)`
      field = now === undefined ? { name, label, type: "text" } : { ...now, name }
      shown.push(field)
    }
    const known = field.options?.some((option) => option.value === String(value))
    if (field.type === "select" && typeof value === "string" && value !== "" && !known) {
      field.options = withSavedChoice(field.options ?? [], value)
    }
  }
  return shown
}

/** Keeps a saved value visible that is not among the choices, e.g. somebody who has left. */
export function withSavedChoice(choices: readonly Choice[], value: string): Choice[] {
  if (value === "" || choices.some((choice) => choice.value === value)) return [...choices]
  const label = /^[0-9a-f-]{36}$/i.test(value) ? "Somebody else" : value
  return [...choices, { value, label }]
}

/** Fields in the conditions that the chosen trigger does not have, so they never match. */
export function missingFields(
  fields: readonly FilterFieldDef[],
  tree: FilterTree | null,
): string[] {
  const used = tree === null ? [] : conditionsIn(tree).map((condition) => condition.field)
  return [...new Set(used)].filter((name) => name !== "" && !isOffered(fields, name))
}

/** What the conditions compare a field with, e.g. the one custom object an automation is for. */
export function valuesComparedWith(tree: FilterTree | null, field: string): string[] {
  const values = (tree === null ? [] : conditionsIn(tree))
    .filter(({ field: name, operator }) => name === field && /^(eq|in)$/.test(operator))
    .flatMap(({ value }) => String(value ?? "").split(","))
    .map((value) => value.trim())
  return [...new Set(values)].filter((value) => value !== "")
}

/** Why these conditions could never match, in a sentence. Null when they can. */
export function describeConditionProblem(tree: FilterTree | null): string | null {
  const isUnset = (value: unknown) => value === undefined || value === null || value === ""
  const open = (tree === null ? [] : conditionsIn(tree)).some(({ operator, value }) => {
    if (operator === "isEmpty" || operator === "isNotEmpty") return false
    if (operator !== "between") return isUnset(value)
    return !Array.isArray(value) || value.length !== 2 || value.some(isUnset)
  })
  return open ? "A condition has no value yet. Fill it in or remove the condition." : null
}

/**
 * The fields "Update a field" can set on the record the trigger is about.
 * Linking another record needs its id, and there is no way to pick one here,
 * so that is left out unless it is what the action does already.
 */
export function writableFields(
  catalogue: WorkflowCatalogue | null,
  trigger: WorkflowTrigger | undefined,
  saved = "",
): WorkflowTriggerField[] {
  const target = catalogue?.targets.find((one) => one.objectType === trigger?.entityType)
  return (target?.fields ?? [])
    .map(
      (name): WorkflowTriggerField =>
        trigger?.fields.find((field) => field.name === name) ?? { name, label: name, type: "text" },
    )
    .filter((field) => field.type !== "record" || field.name === saved)
}

/** Fields that read well in a text. An id does not. */
export function insertableFields(fields: readonly TriggerField[]): TriggerField[] {
  return fields.filter((field) => field.type !== "user" && field.type !== "record")
}

/** Adds the value of a field to a text, where the automation fills it in. */
export function insertField(text: string, name: string): string {
  return `${text}${text === "" || text.endsWith(" ") ? "" : " "}{{${name}}}`
}

/** What is still wrong with an action for this trigger, in a sentence. Null when it can work. */
export function describeActionFit(
  action: WorkflowAction,
  trigger: WorkflowTrigger | undefined,
): string | null {
  if (trigger !== undefined && !trigger.actions.includes(action.type)) {
    return `This action does not work with the trigger "${trigger.label}". Choose another action or remove this one.`
  }
  const problem = describeActionProblem(action)
  if (problem !== null || action.type !== "update_field") return problem
  const field = trigger?.fields.find((candidate) => candidate.name === action.field)
  const isChoice = field?.type === "select" || field?.type === "user"
  return isChoice && (action.value === "" || action.value === null) ? "Choose the new value." : null
}
