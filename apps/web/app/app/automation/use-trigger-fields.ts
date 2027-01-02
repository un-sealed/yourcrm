"use client"

import { useQueries, useQuery } from "@tanstack/react-query"
import type { FilterTree } from "@unsealed-crm/ui"
import { apiFetch, apiFetchRaw } from "@/lib/api-client"
import { useCurrentUser, useWorkspaceAccess } from "@/lib/use-me"
import type { CustomObjectFieldDef, CustomObjectSummary } from "../custom-objects/types"
import type { WorkspaceMember } from "../settings/types"
import {
  fieldsOfCustomObject,
  fieldsOfForm,
  valuesComparedWith,
  type Choice,
  type FormQuestion,
  type TriggerField,
} from "./trigger-fields"
import type { WorkflowTrigger } from "./types"

/** Enough for any list a person can choose from, and an end for a wrong cursor. */
const MAX_ROWS = 1000

async function fetchAll<T>(path: string): Promise<T[]> {
  const rows: T[] = []
  let cursor: string | null = null
  do {
    const query = new URLSearchParams({ limit: "100", ...(cursor !== null && { cursor }) })
    const page: { data: T[]; pagination: { nextCursor: string | null } } = await apiFetchRaw(
      `${path}?${query.toString()}`,
    )
    rows.push(...page.data)
    cursor = page.pagination.nextCursor
  } while (cursor !== null && rows.length < MAX_ROWS)
  return rows
}

/** Things people made, each with fields of its own. */
type Made = {
  /** The field of the event that says which one it is. */
  field: string
  hint: string
  list: () => Promise<Choice[]>
  fieldsOf: (one: Choice) => Promise<TriggerField[]>
}

const CUSTOM_OBJECTS: Made = {
  field: "objectType",
  hint: "To use the fields of a custom object, first add a condition that says which object it is.",
  list: async () =>
    (await fetchAll<CustomObjectSummary>("/api/v1/custom-objects")).map(({ slug, name }) => ({
      value: slug,
      label: name,
    })),
  fieldsOf: async ({ value, label }) =>
    fieldsOfCustomObject(
      label,
      await apiFetch<CustomObjectFieldDef[]>(
        `/api/v1/custom-objects/${encodeURIComponent(value)}/fields`,
      ),
    ),
}

const FORMS: Made = {
  field: "formId",
  hint: "To use the answers of a form, first add a condition that says which form it is.",
  list: async () =>
    (await fetchAll<{ id: string; name: string }>("/api/v1/forms")).map(({ id, name }) => ({
      value: id,
      label: name,
    })),
  fieldsOf: async ({ value, label }) => {
    const form = await apiFetch<{ fields: FormQuestion[] }>(
      `/api/v1/forms/${encodeURIComponent(value)}`,
    )
    return fieldsOfForm(label, form.fields)
  },
}

function madeFor(trigger: WorkflowTrigger | undefined): Made | null {
  if (trigger?.domain === "custom_record") return CUSTOM_OBJECTS
  return trigger?.event === "form.submitted" ? FORMS : null
}

/**
 * All fields of a trigger. An event of a custom object or a form also carries
 * the fields people gave it. Those are loaded for the objects and forms the
 * conditions name, because the fields of one mean nothing for another.
 */
export function useTriggerFields(
  trigger: WorkflowTrigger | undefined,
  conditions: FilterTree | null,
): { fields: TriggerField[]; hint: string | null; loading: boolean } {
  const made = madeFor(trigger)
  const list = useQuery({
    queryKey: ["automation", "made", made?.field],
    enabled: made !== null,
    queryFn: async () => (made === null ? [] : made.list()),
  })
  const named = made === null ? [] : valuesComparedWith(conditions, made.field)
  const chosen = (list.data ?? []).filter(({ value }) => named.includes(value))
  const details = useQueries({
    queries: chosen.map((one) => ({
      queryKey: ["automation", "made", made?.field, one.value],
      queryFn: async () => (made === null ? [] : made.fieldsOf(one)),
    })),
  })

  const own = (trigger?.fields ?? []).map(
    (field): TriggerField =>
      field.name === made?.field && list.data !== undefined
        ? { ...field, type: "select", options: list.data }
        : field,
  )
  const failed = list.isError || details.some((detail) => detail.isError)
  const hint = failed
    ? "Some fields could not be loaded. Reload the page to try again."
    : made !== null && named.length === 0
      ? made.hint
      : null
  return {
    fields: [...own, ...details.flatMap((detail) => detail.data ?? [])],
    hint,
    loading: made !== null && (list.isPending || details.some((detail) => detail.isPending)),
  }
}

/**
 * Who can be chosen as an owner or told about something. Only admins may see
 * the list of members, everybody else can choose themselves.
 */
export function usePeople(): Choice[] {
  const me = useCurrentUser().data
  const seesMembers = useWorkspaceAccess().can("admin")
  const members = useQuery({
    queryKey: ["automation", "people"],
    enabled: seesMembers,
    queryFn: () => fetchAll<WorkspaceMember>("/api/v1/settings/members"),
  })
  if (members.data !== undefined) {
    return members.data
      .filter((member) => member.active)
      .map(({ userId, name, email }) => ({ value: userId, label: name ?? email }))
  }
  return me === undefined || me === null ? [] : [{ value: me.id, label: `${me.name} (you)` }]
}
