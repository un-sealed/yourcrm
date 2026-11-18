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
  ACTION_TYPE_OPTIONS,
  describeActionProblem,
  emptyWorkflowAction,
  objectTypeOfTrigger,
  toConditionFields,
  type WorkflowAction,
  type WorkflowActionType,
  type WorkflowCatalogue,
} from "./types"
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
  const objectType = objectTypeOfTrigger(draft.triggerEvent)
  const conditionFields = useMemo(
    () => toConditionFields(catalogue, objectType),
    [catalogue, objectType],
  )
  const triggerOptions = useMemo(
    () => (catalogue?.triggers ?? []).map((t) => ({ value: t.event, label: t.label })),
    [catalogue],
  )
  const targetFields = useMemo(
    () => catalogue?.targets.find((t) => t.objectType === objectType)?.fields ?? [],
    [catalogue, objectType],
  )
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
              <FilterBuilder
                value={draft.conditions}
                fields={conditionFields}
                onChange={(tree) => patch({ conditions: tree })}
              />
            )}
          </Card>
        </SpineStep>

        <SpineStep marker={<Icon className="h-[18px] w-[18px]">{PAGE_ICONS.arrowRight}</Icon>}>
          <div className="pb-1 pt-2.5">
            <h2 className="text-[17px] font-semibold text-ink-primary">Do this</h2>
            <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-muted">
              Actions run in order and stop at the first failure. They run with the automation
              owner&apos;s permissions — never more. Use{" "}
              <code className="rounded-[6px] bg-surface-1 px-1.5 py-0.5 text-[12px] text-ink-primary shadow-card">
                {"{{field}}"}
              </code>{" "}
              to insert a value from the record.
            </p>
          </div>
        </SpineStep>

        {draft.actions.map((action, index) => {
          const problem = describeActionProblem(action)
          return (
            <SpineStep key={index} marker={index + 1} tone="ink">
              <Card aria-label={`Action ${index + 1}`}>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <Select
                    className="h-10 max-w-[16rem] rounded-pill bg-surface-2 pl-4 font-semibold"
                    aria-label={`Action ${index + 1} type`}
                    value={action.type}
                    disabled={disabled}
                    options={ACTION_TYPE_OPTIONS}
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
                        <TextField
                          id={`action-${index}-title`}
                          value={action.title}
                          disabled={disabled}
                          placeholder="Follow up with {{firstName}}"
                          onChange={(e) =>
                            updateAction(index, { ...action, title: e.target.value })
                          }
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
                          options={targetFields.map((name) => ({ value: name, label: name }))}
                          onChange={(e) =>
                            updateAction(index, { ...action, field: e.target.value })
                          }
                        />
                      </Field>
                      <Field label="New value" htmlFor={`action-${index}-value`}>
                        <TextField
                          id={`action-${index}-value`}
                          value={String(action.value ?? "")}
                          disabled={disabled}
                          onChange={(e) =>
                            updateAction(index, { ...action, value: e.target.value })
                          }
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
                        <TextField
                          id={`action-${index}-notify`}
                          value={action.title}
                          disabled={disabled}
                          placeholder="New lead: {{firstName}}"
                          onChange={(e) =>
                            updateAction(index, { ...action, title: e.target.value })
                          }
                        />
                      </Field>
                      <Field
                        label="Notify user id"
                        htmlFor={`action-${index}-user`}
                        hint="Leave blank to notify the automation owner."
                      >
                        <TextField
                          id={`action-${index}-user`}
                          value={action.userId ?? ""}
                          disabled={disabled}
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

                  {problem !== null ? (
                    <p
                      role="alert"
                      className="rounded-[12px] bg-bad-soft px-3 py-2 text-[13px] text-bad"
                    >
                      {problem}
                    </p>
                  ) : null}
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

/** Body for POST/PATCH — drops the empty strings the API would reject. */
export function toWorkflowPayload(draft: WorkflowDraft): Record<string, unknown> {
  return {
    name: draft.name.trim(),
    description: draft.description.trim() === "" ? null : draft.description.trim(),
    triggerEvent: draft.triggerEvent,
    conditions: draft.conditions,
    actions: draft.actions,
  }
}

/** True when the draft would pass the server's validation. */
export function isWorkflowDraftValid(draft: WorkflowDraft): boolean {
  return (
    draft.name.trim() !== "" &&
    draft.triggerEvent !== "" &&
    draft.actions.length > 0 &&
    draft.actions.every((action) => describeActionProblem(action) === null)
  )
}
