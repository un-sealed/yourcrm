import * as React from "react"
import { cn } from "./utils"

export interface TextFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  className?: string
  invalid?: boolean
}

const PICKER_TYPES = new Set(["date", "datetime-local", "time", "month", "week"])

/**
 * Date/time fields open their picker on a click anywhere in the field, not
 * only on the small icon. `showPicker` is missing in older browsers and
 * throws in cross-origin frames; either way the field still works by typing.
 */
export function openNativePicker(event: React.MouseEvent<HTMLInputElement>): void {
  const input = event.currentTarget as HTMLInputElement & { showPicker?: () => void }
  if (!PICKER_TYPES.has(input.type) || input.readOnly || input.disabled) {
    return
  }
  try {
    input.showPicker?.()
  } catch {
    // Not allowed here; typing still works.
  }
}

/** Accessible name of the show/hide toggle on a password field. */
export function passwordToggleLabel(visible: boolean): string {
  return visible ? "Hide password" : "Show password"
}

const INPUT_CLASSES = [
  "h-10 w-full rounded-ctl border bg-surface-1 px-3.5 text-sm text-ink-primary transition-[border-color,box-shadow] hover:border-border-strong",
  "placeholder:text-ink-muted",
  "focus-visible:border-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand/10",
  "disabled:cursor-not-allowed disabled:opacity-50",
]

/**
 * Single-line text input. Pair with `Field` for label/hint/error.
 * `type="password"` adds an eye button that shows or hides the value.
 */
export const TextField = React.forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { className, invalid = false, onClick, ...props },
  ref,
) {
  if (props.type === "password") {
    return (
      <PasswordField
        ref={ref}
        className={className}
        invalid={invalid}
        onClick={onClick}
        {...props}
      />
    )
  }
  return (
    <input
      ref={ref}
      data-slot="text-field"
      onClick={(event) => {
        onClick?.(event)
        if (!event.defaultPrevented) openNativePicker(event)
      }}
      aria-invalid={invalid || undefined}
      className={cn(
        INPUT_CLASSES,
        invalid ? "border-bad focus-visible:border-bad focus-visible:ring-bad/10" : "border-border",
        className,
      )}
      {...props}
    />
  )
})

/**
 * Password input with a show/hide toggle. The toggle is a real button
 * (keyboard reachable, `aria-pressed`), and the input keeps focus and caret
 * when it is pressed, so revealing mid-typing never interrupts the user.
 */
const PasswordField = React.forwardRef<HTMLInputElement, TextFieldProps>(function PasswordField(
  { className, invalid = false, disabled, ...props },
  ref,
) {
  const [visible, setVisible] = React.useState(false)
  const label = passwordToggleLabel(visible)
  return (
    <div data-slot="password-field" className="relative w-full">
      <input
        ref={ref}
        data-slot="text-field"
        aria-invalid={invalid || undefined}
        disabled={disabled}
        className={cn(
          INPUT_CLASSES,
          "pr-11",
          invalid
            ? "border-bad focus-visible:border-bad focus-visible:ring-bad/10"
            : "border-border",
          className,
        )}
        {...props}
        type={visible ? "text" : "password"}
      />
      <button
        type="button"
        aria-label={label}
        aria-pressed={visible}
        title={label}
        disabled={disabled}
        // Keep focus (and the caret) in the input.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setVisible((value) => !value)}
        className="absolute inset-y-0 right-1 my-auto flex h-8 w-8 items-center justify-center rounded-full text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-strong disabled:pointer-events-none disabled:opacity-50"
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="h-[18px] w-[18px]"
        >
          {visible ? (
            <>
              <path d="M10.7 5.1A10.4 10.4 0 0 1 12 5c5 0 9 4.5 10 7a12.8 12.8 0 0 1-2.4 3.4M6.6 6.6C4.3 8 2.7 10.1 2 12c1 2.5 5 7 10 7 1.9 0 3.6-.6 5-1.5" />
              <path d="M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18" />
            </>
          ) : (
            <>
              <path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z" />
              <circle cx="12" cy="12" r="3" />
            </>
          )}
        </svg>
      </button>
    </div>
  )
})
