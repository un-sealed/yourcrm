"use client"

import { useMemo } from "react"
import { Combobox } from "@unsealed-crm/ui"
import { timezoneOptions } from "@/lib/timezones"

/** Searchable IANA timezone picker. Pair with `Field htmlFor={inputId}`. */
export function TimezoneSelect({
  inputId,
  value,
  onChange,
  disabled = false,
}: {
  inputId: string
  value: string
  onChange: (zone: string) => void
  disabled?: boolean
}) {
  const options = useMemo(() => timezoneOptions(value), [value])
  return (
    <div
      className={disabled ? "pointer-events-none opacity-50" : undefined}
      aria-disabled={disabled || undefined}
    >
      <Combobox
        inputId={inputId}
        label="Timezone"
        value={value}
        onValueChange={(zone) => {
          if (zone !== null) onChange(zone)
        }}
        options={options}
        placeholder="Search timezones, e.g. London or UTC+5"
        emptyLabel="No timezone matches"
      />
    </div>
  )
}
