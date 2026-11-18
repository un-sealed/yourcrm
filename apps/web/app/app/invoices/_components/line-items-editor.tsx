import { Button, CloseGlyph, TextField } from "@unsealed-crm/ui"
import { Icon, PAGE_ICONS } from "@/components/page"

/** The editable fields every draft line has; modules may carry extra fields. */
export type DraftLineFields = {
  description: string
  quantity: string
  unitAmount: string
}

/**
 * Inline line-item rows for create forms: numbered rows on an inset panel
 * with a column legend, so the grid reads like the finished document.
 */
export function LineItemsEditor({
  lines,
  setLine,
  onAdd,
  onRemove,
}: {
  lines: DraftLineFields[]
  setLine: (index: number, patch: Partial<DraftLineFields>) => void
  onAdd: () => void
  onRemove: (index: number) => void
}) {
  return (
    <div className="flex flex-col gap-2">
      <div
        aria-hidden="true"
        className="hidden grid-cols-[1.75rem_minmax(0,1fr)_5rem_7rem_2.5rem] gap-2 px-2 text-[12px] text-ink-muted sm:grid"
      >
        <span />
        <span>Description</span>
        <span>Qty</span>
        <span>Unit price</span>
        <span />
      </div>
      <ol className="flex flex-col gap-2">
        {lines.map((line, index) => (
          <li
            key={index}
            className="grid grid-cols-[1.75rem_minmax(0,1fr)_2.5rem] items-center gap-2 rounded-[16px] bg-surface-2 p-2 sm:grid-cols-[1.75rem_minmax(0,1fr)_5rem_7rem_2.5rem]"
          >
            <span
              aria-hidden="true"
              className="flex h-7 w-7 items-center justify-center rounded-full bg-surface-1 text-[12px] font-semibold tabular-nums text-ink-muted"
            >
              {index + 1}
            </span>
            <TextField
              value={line.description}
              onChange={(e) => setLine(index, { description: e.currentTarget.value })}
              placeholder="Description"
              aria-label={`Line ${index + 1} description`}
            />
            <div className="col-start-2 grid grid-cols-2 gap-2 sm:col-start-auto sm:contents">
              <TextField
                value={line.quantity}
                onChange={(e) => setLine(index, { quantity: e.currentTarget.value })}
                placeholder="Qty"
                inputMode="numeric"
                aria-label={`Line ${index + 1} quantity`}
                className="tabular-nums"
              />
              <TextField
                value={line.unitAmount}
                onChange={(e) => setLine(index, { unitAmount: e.currentTarget.value })}
                placeholder="0.00"
                inputMode="decimal"
                aria-label={`Line ${index + 1} unit amount`}
                className="tabular-nums"
              />
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="row-start-1 h-9 w-9 hover:bg-bad-soft hover:text-bad sm:row-start-auto"
              aria-label={`Remove line ${index + 1}`}
              onClick={() => onRemove(index)}
              disabled={lines.length === 1}
            >
              <CloseGlyph />
            </Button>
          </li>
        ))}
      </ol>
      <div>
        <Button type="button" variant="secondary" size="sm" onClick={onAdd}>
          <Icon className="h-4 w-4">{PAGE_ICONS.plus}</Icon>
          Add line
        </Button>
      </div>
    </div>
  )
}
