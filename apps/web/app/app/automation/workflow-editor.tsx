"use client"

import { useMemo } from "react"
import {
  Button,
  Field,
  FilterBuilder,
  Select,
  TextArea,
  TextField,
  cn,
  createFilterId,
  emptyFilterTree,
  type FilterTree,
} from "@unsealed-crm/ui"
import {
  describeActionFit,
  describeConditionProblem,
  insertableFields,
  insertField,
  missingFields,
  toConditionFields,
  withSavedChoice,
  withSavedConditions,
  writableFields,
  type Choice,
  type TriggerField,
} from "./trigger-fields"
import {
  ACTION_TYPE_OPTIONS,
  describeActionProblem,
  describeTrigger,
  emptyWorkflowAction,
  triggerOf,
  type Workflow,
  type WorkflowAction,
  type WorkflowActionType,
  type WorkflowCatalogue,
  type WorkflowTriggerField,
} from "./types"
import { usePeople, useTriggerFields } from "./use-trigger-fields"
import { Card, CardHeader, FormCard, FormSection, Icon, PAGE_ICONS } from "@/components/page"

export type WorkflowDraft = {
  name: string
  description: string
  triggerEvent: string
  conditions: FilterTree | null
  actions: WorkflowAction[]
}

export type WorkflowEditorProps = {
  draft: WorkflowDraft
  catalogue: WorkflowCatalogue | null
  disabled?: boolean
  onChange: (draft: WorkflowDraft) => void
}

/**
 * Progressive workflow form: trigger first, then optional conditions, then
 * the ordered actions. Shared by the create and edit pages so both post
 * exactly the shape the API validates.
 *
 * The condition editor is the shared `FilterBuilder` — this module adds no
 * second filter UI and no second filter model.
 */
export function WorkflowEditor({
  draft,
  catalogue,
  disabled = false,
  onChange,
}: WorkflowEditorProps) {
  const trigger = triggerOf(catalogue, draft.triggerEvent)
  const people = usePeople()
  const { fields, hint, loading } = useTriggerFields(trigger, draft.conditions)
  const offeredFields = toConditionFields(trigger, fields, people)
  const conditionFields = withSavedConditions(offeredFields, draft.conditions)
  const missing =
    trigger === undefined || loading ? [] : missingFields(offeredFields, draft.conditions)
  const conditionProblem = describeConditionProblem(draft.conditions)

  const chosen = describeTrigger(draft.triggerEvent, catalogue)
  const isGone = draft.triggerEvent !== "" && !chosen.available
  const triggerOptions = useMemo(() => {
    const offered = (catalogue?.triggers ?? []).map((t) => ({ value: t.event, label: t.label }))
    if (draft.triggerEvent === "" || trigger !== undefined) return offered
    const label = isGone ? `${chosen.label} (not available)` : chosen.label
    return [{ value: draft.triggerEvent, label, disabled: isGone }, ...offered]
  }, [catalogue, trigger, draft.triggerEvent, chosen.label, isGone])

  const insertable = insertableFields(fields)
  const maxActions = catalogue?.maxActions ?? 20

  const patch = (next: Partial<WorkflowDraft>) => onChange({ ...draft, ...next })

  const updateAction = (index: number, next: WorkflowAction) =>
    patch({ actions: draft.actions.map((action, i) => (i === index ? next : action)) })

  const moveAction = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= draft.actions.length) return
    const actions = [...draft.actions]
    const moved = actions[index]
    const swapped = actions[target]
    if (moved === undefined || swapped === undefined) return
    actions[index] = swapped
    actions[target] = moved
    patch({ actions })
  }

  return (
    <div className="flex flex-col gap-4">
      <FormCard>
        <FormSection title="Name it" description="What your team will see in the list.">
          <Field label="Name" htmlFor="workflow-name" required>
            <TextField
              id="workflow-name"
              value={draft.name}
              disabled={disabled}
              placeholder="Welcome new people"
              onChange={(e) => patch({ name: e.target.value })}
            />
          </Field>
          <Field label="Description" htmlFor="workflow-description" hint="Optional.">
            <TextArea
              id="workflow-description"
              rows={2}
              value={draft.description}
              disabled={disabled}
              onChange={(e) => patch({ description: e.target.value })}
            />
          </Field>
        </FormSection>
      </FormCard>

      <ol aria-label="Workflow steps" className="flex flex-col">
        <SpineStep
          marker={<Icon className="h-[18px] w-[18px]">{STEP_ICONS.bolt}</Icon>}
          tone="volt"
        >
          <Card>
            <CardHeader
              title="When this happens"
              subtitle="The CRM event that starts the automation."
            />
            <Field
              label="Trigger"
              htmlFor="workflow-trigger"
              required
              hint="Only real CRM events can start an automation — an automation's own events cannot."
            >
              <Select
                id="workflow-trigger"
                value={draft.triggerEvent}
                disabled={disabled}
                placeholder="Choose an event"
                options={triggerOptions}
                onChange={(e) => patch({ triggerEvent: e.target.value })}
              />
            </Field>
            {isGone ? (
              <Problem className="mt-3">
                &quot;{chosen.label}&quot; is not available any more, so this automation never runs.
                Choose another trigger.
              </Problem>
            ) : null}
          </Card>
        </SpineStep>

        <SpineStep marker={<Icon className="h-[18px] w-[18px]">{PAGE_ICONS.filter}</Icon>}>
          <Card>
            <CardHeader
              title="Only if (optional)"
              subtitle="Narrow which events the automation reacts to."
              action={
                draft.conditions !== null ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={() => patch({ conditions: null })}
                  >
                    Remove conditions
                  </Button>
                ) : undefined
              }
            />
            {draft.conditions === null ? (
              <div className="flex flex-wrap items-center gap-3 rounded-[16px] bg-surface-2 p-4">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => patch({ conditions: emptyFilterTree(createFilterId("group")) })}
                >
                  Add conditions
                </Button>
                <p className="text-[13px] text-ink-muted">
                  With no conditions the automation runs on every matching event.
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <FilterBuilder
                  value={draft.conditions}
                  fields={conditionFields}
                  onChange={(tree) => patch({ conditions: tree })}
                />
                {hint !== null ? <p className="text-[13px] text-ink-muted">{hint}</p> : null}
                {missing.length > 0 ? (
                  <Problem>
                    &quot;{chosen.label}&quot; does not come with {missing.join(", ")}. Choose
                    another field for these conditions or remove them.
                  </Problem>
                ) : null}
                {conditionProblem !== null ? <Problem>{conditionProblem}</Problem> : null}
              </div>
            )}
          </Card>
        </SpineStep>

        <SpineStep marker={<Icon className="h-[18px] w-[18px]">{PAGE_ICONS.arrowRight}</Icon>}>
          <div className="pb-1 pt-2.5">
            <h2 className="text-[17px] font-semibold text-ink-primary">Do this</h2>
            <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-muted">
              Actions run in order and stop at the first failure. They run with the automation
              owner&apos;s permissions — never more. A value in double braces is filled in when the
              automation runs.
            </p>
          </div>
        </SpineStep>

        {draft.actions.map((action, index) => {
          const problem = describeActionFit(action, trigger)
          const targetFields =
            action.type === "update_field" ? writableFields(catalogue, trigger, action.field) : []
          return (
            <SpineStep key={index} marker={index + 1} tone="ink">
              <Card aria-label={`Action ${index + 1}`}>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <Select
                    className="h-10 max-w-[16rem] rounded-pill bg-surface-2 pl-4 font-semibold"
                    aria-label={`Action ${index + 1} type`}
                    value={action.type}
                    disabled={disabled}
                    options={ACTION_TYPE_OPTIONS.filter(
                      ({ value }) =>
                        value === action.type || (trigger?.actions.includes(value) ?? true),
                    )}
                    onChange={(e) =>
                      updateAction(index, emptyWorkflowAction(e.target.value as WorkflowActionType))
                    }
                  />
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9"
                      disabled={disabled || index === 0}
                      aria-label={`Move action ${index + 1} up`}
                      onClick={() => moveAction(index, -1)}
                    >
                      <Icon className="h-4 w-4">{STEP_ICONS.up}</Icon>
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9"
                      disabled={disabled || index === draft.actions.length - 1}
                      aria-label={`Move action ${index + 1} down`}
                      onClick={() => moveAction(index, 1)}
                    >
                      <Icon className="h-4 w-4">{STEP_ICONS.down}</Icon>
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-9 w-9 hover:bg-bad-soft hover:text-bad"
                      disabled={disabled || draft.actions.length === 1}
                      aria-label={`Remove action ${index + 1}`}
                      onClick={() =>
                        patch({ actions: draft.actions.filter((_item, i) => i !== index) })
                      }
                    >
                      <Icon className="h-4 w-4">{PAGE_ICONS.trash}</Icon>
                    </Button>
                  </div>
                </div>

                <div className="flex flex-col gap-3">
                  {action.type === "create_task" ? (
                    <>
                      <Field label="Task title" htmlFor={`action-${index}-title`} required>
                        <TextWithValues
                          id={`action-${index}-title`}
                          value={action.title}
                          disabled={disabled}
                          fields={insertable}
                          placeholder="Follow up"
                          onChange={(title) => updateAction(index, { ...action, title })}
                        />
                      </Field>
                      <Field label="Due in (days)" htmlFor={`action-${index}-due`}>
                        <TextField
                          id={`action-${index}-due`}
                          type="number"
                          min={0}
                          max={365}
                          value={action.dueInDays ?? ""}
                          disabled={disabled}
                          onChange={(e) =>
                            updateAction(index, {
                              ...action,
                              dueInDays: e.target.value === "" ? null : Number(e.target.value),
                            })
                          }
                        />
                      </Field>
                    </>
                  ) : null}

                  {action.type === "update_field" ? (
                    <>
                      <Field label="Field" htmlFor={`action-${index}-field`} required>
                        <Select
                          id={`action-${index}-field`}
                          value={action.field}
                          disabled={disabled}
                          placeholder={
                            targetFields.length === 0
                              ? "This record type cannot be updated by automations"
                              : "Choose a field"
                          }
                          options={withSavedChoice(
                            targetFields.map(({ name, label }) => ({ value: name, label })),
                            action.field,
                          )}
                          onChange={(e) =>
                            updateAction(index, { ...action, field: e.target.value, value: "" })
                          }
                        />
                      </Field>
                      <Field label="New value" htmlFor={`action-${index}-value`}>
                        <NewValue
                          id={`action-${index}-value`}
                          field={targetFields.find(({ name }) => name === action.field)}
                          value={String(action.value ?? "")}
                          people={people}
                          insertable={insertable}
                          disabled={disabled}
                          onChange={(value) => updateAction(index, { ...action, value })}
                        />
                      </Field>
                    </>
                  ) : null}

                  {action.type === "add_tag" ? (
                    <Field label="Tag" htmlFor={`action-${index}-tag`} required>
                      <TextField
                        id={`action-${index}-tag`}
                        value={action.tag}
                        disabled={disabled}
                        placeholder="vip"
                        onChange={(e) => updateAction(index, { ...action, tag: e.target.value })}
                      />
                    </Field>
                  ) : null}

                  {action.type === "notify" ? (
                    <>
                      <Field label="Notification title" htmlFor={`action-${index}-notify`} required>
                        <TextWithValues
                          id={`action-${index}-notify`}
                          value={action.title}
                          disabled={disabled}
                          fields={insertable}
                          placeholder="Take a look"
                          onChange={(title) => updateAction(index, { ...action, title })}
                        />
                      </Field>
                      <Field label="Who gets it" htmlFor={`action-${index}-user`}>
                        <Select
                          id={`action-${index}-user`}
                          value={action.userId ?? ""}
                          disabled={disabled}
                          options={[
                            { value: "", label: "The automation owner" },
                            ...withSavedChoice(people, action.userId ?? ""),
                          ]}
                          onChange={(e) =>
                            updateAction(index, {
                              ...action,
                              userId: e.target.value === "" ? null : e.target.value,
                            })
                          }
                        />
                      </Field>
                    </>
                  ) : null}

                  {problem !== null ? <Problem>{problem}</Problem> : null}
                </div>
              </Card>
            </SpineStep>
          )
        })}

        <SpineStep marker={<Icon className="h-[18px] w-[18px]">{PAGE_ICONS.plus}</Icon>} last>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button
              variant="outline"
              disabled={disabled || draft.actions.length >= maxActions}
              onClick={() =>
                patch({ actions: [...draft.actions, emptyWorkflowAction("create_task")] })
              }
            >
              Add action
            </Button>
            {draft.actions.length >= maxActions ? (
              <p className="text-[13px] text-ink-muted">
                An automation may have at most {maxActions} actions.
              </p>
            ) : null}
          </div>
        </SpineStep>
      </ol>
    </div>
  )
}

function Problem({ className, children }: { className?: string; children: React.ReactNode }) {
  return (
    <p
      role="alert"
      className={cn("rounded-[12px] bg-bad-soft px-3 py-2 text-[13px] text-bad", className)}
    >
      {children}
    </p>
  )
}

/** A text and a list of values to put into it, so nobody has to know how they are written. */
function TextWithValues({
  id,
  value,
  fields,
  disabled,
  placeholder,
  onChange,
}: {
  id: string
  value: string
  fields: TriggerField[]
  disabled: boolean
  placeholder?: string
  onChange: (value: string) => void
}) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <TextField
        id={id}
        className="min-w-0 sm:flex-1"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
      />
      {fields.length > 0 ? (
        <Select
          className="sm:w-44"
          aria-label="Insert a value"
          value=""
          disabled={disabled}
          placeholder="Insert a value"
          options={fields.map(({ name, label }) => ({ value: name, label }))}
          onChange={(e) => {
            if (e.target.value !== "") onChange(insertField(value, e.target.value))
          }}
        />
      ) : null}
    </div>
  )
}

/** The new value of a field, asked for in the way the field needs it. */
function NewValue({
  id,
  field,
  value,
  people,
  insertable,
  disabled,
  onChange,
}: {
  id: string
  field: WorkflowTriggerField | undefined
  value: string
  people: Choice[]
  insertable: TriggerField[]
  disabled: boolean
  onChange: (value: string) => void
}) {
  if (field?.type === "select" || field?.type === "user") {
    const choices = field.type === "user" ? people : (field.options ?? [])
    return (
      <Select
        id={id}
        value={value}
        disabled={disabled}
        placeholder="Choose"
        options={withSavedChoice(choices, value)}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  }
  if (field?.type === "number" || field?.type === "date") {
    return (
      <TextField
        id={id}
        type={field.type}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  }
  return (
    <TextWithValues
      id={id}
      value={value}
      fields={insertable}
      disabled={disabled}
      onChange={onChange}
    />
  )
}

const STEP_ICONS = {
  bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7z" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  down: <path d="M12 5v14M18 13l-6 6-6-6" />,
}

/**
 * One node on the workflow spine: a disc on the left, joined to the next
 * node by a hairline, with the step's content (usually a `Card`) beside it.
 */
function SpineStep({
  marker,
  tone = "plain",
  last = false,
  children,
}: {
  marker: React.ReactNode
  tone?: "plain" | "volt" | "ink"
  last?: boolean
  children: React.ReactNode
}) {
  return (
    <li className="relative grid grid-cols-[44px_minmax(0,1fr)] gap-3 pb-4 last:pb-0 md:gap-4">
      {!last ? (
        <span
          aria-hidden="true"
          className="absolute bottom-0 left-[21px] top-11 w-0.5 rounded-full bg-border-strong"
        />
      ) : null}
      <span
        aria-hidden="true"
        className={cn(
          "relative mt-1 flex h-11 w-11 items-center justify-center rounded-full text-sm font-semibold tabular-nums",
          tone === "volt" && "bg-volt text-volt-ink",
          tone === "ink" && "bg-brand text-surface-1",
          tone === "plain" && "bg-surface-1 text-ink-primary shadow-card ring-1 ring-border",
        )}
      >
        {marker}
      </span>
      <div className="min-w-0">{children}</div>
    </li>
  )
}

/** Body for POST — drops the empty strings the API would reject. */
export function toWorkflowPayload(draft: WorkflowDraft): Record<string, unknown> {
  return {
    name: draft.name.trim(),
    description: draft.description.trim() === "" ? null : draft.description.trim(),
    triggerEvent: draft.triggerEvent,
    conditions: draft.conditions,
    actions: draft.actions,
  }
}

const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

function whatChanged(draft: WorkflowDraft, saved: Workflow) {
  return {
    trigger: draft.triggerEvent !== saved.triggerEvent,
    conditions: !isSame(draft.conditions, saved.conditions),
    actions: !isSame(draft.actions, saved.actions ?? []),
  }
}

/**
 * Body for PATCH. What did not change stays out: the API refuses a trigger that
 * is no longer available, and an automation that has one can still be renamed.
 */
export function toWorkflowPatch(draft: WorkflowDraft, saved: Workflow): Record<string, unknown> {
  const { triggerEvent, conditions, actions, ...rest } = toWorkflowPayload(draft)
  const changed = whatChanged(draft, saved)
  return {
    ...rest,
    ...(changed.trigger && { triggerEvent }),
    ...(changed.conditions && { conditions }),
    ...(changed.actions && { actions }),
  }
}

/**
 * True when the API would accept the draft. What was saved before and is left
 * alone does not count, just as on the server.
 */
export function isWorkflowDraftValid(
  draft: WorkflowDraft,
  catalogue: WorkflowCatalogue | null = null,
  saved?: Workflow,
): boolean {
  const isComplete =
    draft.name.trim() !== "" &&
    draft.triggerEvent !== "" &&
    draft.actions.length > 0 &&
    draft.actions.every((action) => describeActionProblem(action) === null)
  if (!isComplete) return false
  const changed =
    saved === undefined
      ? { trigger: true, conditions: true, actions: true }
      : whatChanged(draft, saved)
  if (changed.conditions && describeConditionProblem(draft.conditions) !== null) return false
  if (!changed.trigger && !changed.actions) return true
  const trigger = triggerOf(catalogue, draft.triggerEvent)
  return draft.actions.every((action) => describeActionFit(action, trigger) === null)
}
