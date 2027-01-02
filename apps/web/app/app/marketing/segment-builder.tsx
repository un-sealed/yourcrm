"use client"

import {
  Button,
  Field,
  FilterBuilder,
  TextArea,
  TextField,
  emptyFilterTree,
  type FilterTree,
} from "@unsealed-crm/ui"
import { FormSection } from "@/components/page"
import { countConditions } from "@/lib/filter-count"
import { MARKETING_SEGMENT_FILTER_FIELDS } from "./types"

/** Editable shape of a segment definition (create and edit share it). */
export type MarketingSegmentDraft = {
  name: string
  description: string
  filter: FilterTree
}

export function emptySegmentDraft(): MarketingSegmentDraft {
  return { name: "", description: "", filter: emptyFilterTree() }
}

/** Request body for POST/PATCH `/api/v1/marketing/segments`. */
export function segmentDraftToBody(draft: MarketingSegmentDraft): Record<string, unknown> {
  return {
    name: draft.name.trim(),
    description: draft.description.trim() === "" ? null : draft.description.trim(),
    filter: draft.filter,
  }
}

export interface MarketingSegmentBuilderProps {
  value: MarketingSegmentDraft
  onChange: (draft: MarketingSegmentDraft) => void
  onPreview?: () => void
  previewCount?: number | null
  previewing?: boolean
  /** What the API says about the name, for example that it is taken. */
  nameError?: string
}

/**
 * Segment audience builder: name/description plus the `FilterBuilder`
 * against the person field allowlist — a marketing segment IS a saved
 * filter over people, using the one shared filter-tree model (see
 * `types.ts`). Renders two `FormSection`s; callers place it inside a
 * `FormCard` (create and detail pages share it).
 */
export function MarketingSegmentBuilder({
  value,
  onChange,
  onPreview,
  previewCount = null,
  previewing = false,
  nameError,
}: MarketingSegmentBuilderProps) {
  const patch = (next: Partial<MarketingSegmentDraft>) => onChange({ ...value, ...next })
  const conditions = countConditions(value.filter)

  return (
    <>
      <FormSection title="Segment" description="A recognisable name for the people this targets.">
        <Field label="Segment name" htmlFor="segment-name" error={nameError} required>
          <TextField
            id="segment-name"
            value={value.name}
            onChange={(event) => patch({ name: event.currentTarget.value })}
            placeholder="Active customers"
            required
          />
        </Field>
        <Field label="Description" htmlFor="segment-description">
          <TextArea
            id="segment-description"
            value={value.description}
            onChange={(event) => patch({ description: event.currentTarget.value })}
            placeholder="Who is this audience, and why?"
          />
        </Field>
      </FormSection>

      <FormSection
        title="Audience"
        description="Conditions over people. Everyone who matches is in the segment."
      >
        <div role="group" aria-label="Audience filter" className="flex flex-col gap-4">
          <FilterBuilder
            value={value.filter}
            onChange={(filter) => patch({ filter })}
            fields={MARKETING_SEGMENT_FILTER_FIELDS}
          />
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-[16px] bg-surface-2 p-4">
            <div className="min-w-0">
              {previewCount !== null ? (
                <p className="text-sm text-ink-secondary">
                  <span className="mr-1.5 text-[28px] font-light leading-none tracking-[-0.03em] text-ink-primary">
                    {previewCount.toLocaleString()}
                  </span>
                  {previewCount === 1 ? "person matches" : "people match"} this filter right now.
                </p>
              ) : (
                <p className="text-sm text-ink-muted">
                  {conditions === 0
                    ? "No conditions yet. Add one to narrow the audience."
                    : `${conditions} ${conditions === 1 ? "condition" : "conditions"} set.`}
                </p>
              )}
            </div>
            {onPreview ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={previewing}
                onClick={onPreview}
              >
                {previewing ? "Counting…" : "Preview count"}
              </Button>
            ) : null}
          </div>
        </div>
      </FormSection>
    </>
  )
}
