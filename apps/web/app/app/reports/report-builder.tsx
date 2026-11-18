"use client"

import {
  Button,
  Checkbox,
  Field,
  FilterBuilder,
  Select,
  TextArea,
  TextField,
  emptyFilterTree,
  type FilterTree,
} from "@unsealed-crm/ui"
import { FormSection } from "@/components/page"
import {
  AGGREGATE_OPTIONS,
  VISIBILITY_OPTIONS,
  toFieldOptions,
  toFilterFields,
  type ReportAggregateFunction,
  type ReportAggregation,
  type ReportColumn,
  type ReportObjectCatalogEntry,
  type ReportSort,
} from "./types"

/** Editable shape of a report definition (create and edit share it). */
export type ReportDraft = {
  name: string
  description: string
  objectType: string
  visibility: string
  filter: FilterTree
  groupBy: string
  aggregations: ReportAggregation[]
  columns: ReportColumn[]
  sort: ReportSort[]
  rowLimit: number
}

export function emptyDraft(objectType = ""): ReportDraft {
  return {
    name: "",
    description: "",
    objectType,
    visibility: "shared",
    filter: emptyFilterTree(),
    groupBy: "",
    aggregations: [],
    columns: [],
    sort: [],
    rowLimit: 100,
  }
}

/** Request body for POST/PATCH `/api/v1/reports`. */
export function draftToBody(draft: ReportDraft): Record<string, unknown> {
  const grouped = draft.groupBy !== "" || draft.aggregations.length > 0
  return {
    name: draft.name.trim(),
    description: draft.description.trim() === "" ? null : draft.description.trim(),
    objectType: draft.objectType,
    visibility: draft.visibility,
    filter: draft.filter.children.length === 0 ? null : draft.filter,
    groupBy: draft.groupBy === "" ? null : draft.groupBy,
    aggregations: draft.aggregations.length === 0 ? null : draft.aggregations,
    columns: grouped || draft.columns.length === 0 ? null : draft.columns,
    sort: draft.sort.length === 0 ? null : draft.sort,
    rowLimit: draft.rowLimit,
  }
}

/** Result keys a definition can be sorted by (dimension + metric keys). */
export function sortableKeys(draft: ReportDraft): { value: string; label: string }[] {
  const grouped = draft.groupBy !== "" || draft.aggregations.length > 0
  if (!grouped) {
    return draft.columns.map((column) => ({ value: column.field, label: column.field }))
  }
  const keys: { value: string; label: string }[] = []
  if (draft.groupBy !== "") keys.push({ value: draft.groupBy, label: draft.groupBy })
  const metrics = draft.aggregations.length > 0 ? draft.aggregations : [{ fn: "count" as const }]
  for (const metric of metrics) {
    const key = metric.field ? `${metric.fn}_${metric.field}` : "count"
    keys.push({ value: key, label: key })
  }
  return keys
}

export interface ReportBuilderProps {
  catalogue: ReportObjectCatalogEntry[]
  value: ReportDraft
  onChange: (draft: ReportDraft) => void
  /** Object type is fixed once the report exists (results would change shape). */
  lockObjectType?: boolean
}

/**
 * Report definition builder. Every input is bound to the allowlist the API
 * publishes at `/api/v1/reports/objects`, so the UI can only compose
 * definitions the server is willing to execute.
 *
 * Renders a run of page-kit `FormSection`s; the caller supplies the
 * surface (`FormCard` on create, the definition tab's card on detail).
 */
export function ReportBuilder({
  catalogue,
  value,
  onChange,
  lockObjectType = false,
}: ReportBuilderProps) {
  const entry = catalogue.find((object) => object.objectType === value.objectType)
  const filterFields = toFilterFields(entry)
  const allFields = toFieldOptions(entry)
  const numericFields = toFieldOptions(entry, (type) => type === "number")
  const grouped = value.groupBy !== "" || value.aggregations.length > 0

  const patch = (next: Partial<ReportDraft>) => onChange({ ...value, ...next })

  const setAggregation = (index: number, next: Partial<ReportAggregation>) => {
    patch({
      aggregations: value.aggregations.map((item, i) =>
        i === index ? { ...item, ...next } : item,
      ),
    })
  }

  return (
    <>
      <FormSection title="Basics" description="Name the report and pick the object it reads.">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Report name" htmlFor="report-name" required>
            <TextField
              id="report-name"
              value={value.name}
              onChange={(event) => patch({ name: event.currentTarget.value })}
              placeholder="Open deals by stage"
              required
            />
          </Field>
          <Field label="Reports on" htmlFor="report-object">
            <Select
              id="report-object"
              value={value.objectType}
              disabled={lockObjectType}
              onChange={(event) =>
                patch({
                  objectType: event.currentTarget.value,
                  // Fields belong to an object: reset everything derived.
                  filter: emptyFilterTree(),
                  groupBy: "",
                  aggregations: [],
                  columns: [],
                  sort: [],
                })
              }
              options={[
                { value: "", label: "Choose an object…" },
                ...catalogue.map((object) => ({
                  value: object.objectType,
                  label: object.label,
                })),
              ]}
            />
          </Field>
        </div>
        <Field label="Description" htmlFor="report-description">
          <TextArea
            id="report-description"
            value={value.description}
            onChange={(event) => patch({ description: event.currentTarget.value })}
            placeholder="What question does this report answer?"
          />
        </Field>
      </FormSection>

      <FormSection title="Filters" description="Only records matching these conditions are read.">
        <section aria-label="Filters">
          <FilterBuilder
            value={value.filter}
            onChange={(filter) => patch({ filter })}
            fields={filterFields}
          />
        </section>
      </FormSection>

      <FormSection
        title="Metrics"
        description="Group rows and summarise them, or leave empty to list records."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Group by" htmlFor="report-group">
            <Select
              id="report-group"
              value={value.groupBy}
              onChange={(event) => patch({ groupBy: event.currentTarget.value, sort: [] })}
              options={[{ value: "", label: "No grouping" }, ...allFields]}
            />
          </Field>
          <Field label="Row limit" htmlFor="report-limit">
            <TextField
              id="report-limit"
              type="number"
              min={1}
              max={500}
              value={String(value.rowLimit)}
              onChange={(event) =>
                patch({
                  rowLimit: Math.min(Math.max(Number(event.currentTarget.value) || 1, 1), 500),
                })
              }
            />
          </Field>
        </div>

        <section aria-label="Metrics" className="flex flex-col gap-2">
          {value.aggregations.length === 0 ? (
            <p className="rounded-[16px] bg-surface-2 px-4 py-3 text-[13px] text-ink-muted">
              No metrics: the report lists records as a table.
            </p>
          ) : null}
          {value.aggregations.map((aggregation, index) => (
            <div
              key={`${aggregation.fn}-${String(index)}`}
              className="flex flex-wrap items-end gap-3 rounded-[16px] bg-surface-2 p-3"
            >
              <Field label="Function" htmlFor={`metric-fn-${String(index)}`}>
                <Select
                  id={`metric-fn-${String(index)}`}
                  className="w-40"
                  value={aggregation.fn}
                  onChange={(event) =>
                    setAggregation(index, {
                      fn: event.currentTarget.value as ReportAggregateFunction,
                    })
                  }
                  options={AGGREGATE_OPTIONS}
                />
              </Field>
              <Field label="Field" htmlFor={`metric-field-${String(index)}`}>
                <Select
                  id={`metric-field-${String(index)}`}
                  className="w-48"
                  value={aggregation.field ?? ""}
                  onChange={(event) =>
                    setAggregation(index, {
                      field: event.currentTarget.value === "" ? null : event.currentTarget.value,
                    })
                  }
                  options={[
                    {
                      value: "",
                      label: aggregation.fn === "count" ? "All rows" : "Choose a field…",
                    },
                    ...(aggregation.fn === "sum" || aggregation.fn === "avg"
                      ? numericFields
                      : allFields),
                  ]}
                />
              </Field>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mb-1 ml-auto text-bad hover:bg-bad-soft hover:text-bad"
                onClick={() =>
                  patch({
                    aggregations: value.aggregations.filter((_, i) => i !== index),
                    sort: [],
                  })
                }
              >
                Remove
              </Button>
            </div>
          ))}
          <div>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={value.aggregations.length >= 5}
              onClick={() =>
                patch({ aggregations: [...value.aggregations, { fn: "count" }], sort: [] })
              }
            >
              Add metric
            </Button>
          </div>
        </section>
      </FormSection>

      {!grouped ? (
        <FormSection title="Columns" description="Fields shown for each record in the table.">
          <section aria-label="Columns" className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-2">
              {allFields.map((option) => {
                const checked = value.columns.some((column) => column.field === option.value)
                return (
                  <label
                    key={option.value}
                    htmlFor={`column-${option.value}`}
                    className={
                      checked
                        ? "flex h-9 cursor-pointer items-center gap-2 rounded-pill bg-surface-1 pl-2.5 pr-3.5 text-[13px] font-semibold text-ink-primary ring-1 ring-border-strong"
                        : "flex h-9 cursor-pointer items-center gap-2 rounded-pill bg-surface-2 pl-2.5 pr-3.5 text-[13px] font-medium text-ink-secondary hover:bg-border"
                    }
                  >
                    <Checkbox
                      id={`column-${option.value}`}
                      checked={checked}
                      onChange={() =>
                        patch({
                          columns: checked
                            ? value.columns.filter((column) => column.field !== option.value)
                            : [...value.columns, { field: option.value }],
                          sort: [],
                        })
                      }
                    />
                    {option.label}
                  </label>
                )
              })}
            </div>
            {value.columns.length === 0 ? (
              <p className="text-[13px] text-ink-muted">
                No columns selected: the server picks a sensible default set.
              </p>
            ) : null}
          </section>
        </FormSection>
      ) : null}

      <FormSection title="Sorting" description="Result order and who can see this report.">
        <section aria-label="Sorting" className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Sort by" htmlFor="report-sort-field">
              <Select
                id="report-sort-field"
                value={value.sort[0]?.field ?? ""}
                onChange={(event) =>
                  patch({
                    sort:
                      event.currentTarget.value === ""
                        ? []
                        : [
                            {
                              field: event.currentTarget.value,
                              direction: value.sort[0]?.direction ?? "desc",
                            },
                          ],
                  })
                }
                options={[{ value: "", label: "Default order" }, ...sortableKeys(value)]}
              />
            </Field>
            <Field label="Direction" htmlFor="report-sort-direction">
              <Select
                id="report-sort-direction"
                value={value.sort[0]?.direction ?? "desc"}
                disabled={value.sort.length === 0}
                onChange={(event) =>
                  patch({
                    sort: value.sort.map((entry) => ({
                      ...entry,
                      direction: event.currentTarget.value === "asc" ? "asc" : "desc",
                    })),
                  })
                }
                options={[
                  { value: "desc", label: "Descending" },
                  { value: "asc", label: "Ascending" },
                ]}
              />
            </Field>
          </div>
          <Field label="Visibility" htmlFor="report-visibility">
            <Select
              id="report-visibility"
              value={value.visibility}
              onChange={(event) => patch({ visibility: event.currentTarget.value })}
              options={VISIBILITY_OPTIONS}
            />
          </Field>
        </section>
      </FormSection>
    </>
  )
}
