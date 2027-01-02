"use client"

import { cn } from "@unsealed-crm/ui"
import { formatBytes } from "@/components/files/types"
import { useFileLimits } from "@/components/files/upload-area"

/** How full the workspace is. Says nothing while that is unknown: it is a side note. */
export function SpaceUsed() {
  const { data } = useFileLimits()
  if (!data) return null
  if (data.workspaceBytes === null) {
    return <p className="text-[12.5px] text-ink-secondary">{formatBytes(data.usedBytes)} used</p>
  }
  const percent = Math.min(100, (data.usedBytes / data.workspaceBytes) * 100)
  return (
    <div className="w-48">
      <p className="text-[12.5px] tabular-nums text-ink-secondary">
        {formatBytes(data.usedBytes)} of {formatBytes(data.workspaceBytes)} used
      </p>
      <div
        role="meter"
        aria-label="Space used"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(percent)}
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-2"
      >
        <div
          className={cn("h-full rounded-full", percent >= 90 ? "bg-bad" : "bg-brand")}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  )
}
