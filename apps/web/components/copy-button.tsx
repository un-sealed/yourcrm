"use client"

import { useEffect, useState } from "react"
import { Button, toast } from "@unsealed-crm/ui"

/** Copies `text`. For things people can see only once, so a failure has to be noticed. */
export function CopyButton({ text, label = "Copy" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 2_000)
    return () => clearTimeout(timer)
  }, [copied])

  async function copy(): Promise<void> {
    try {
      // Missing altogether when the page is not served over https.
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      toast({
        title: "Copying didn't work",
        description: "Select the text and copy it yourself.",
        tone: "error",
      })
    }
  }

  return (
    <Button type="button" size="sm" variant="outline" onClick={() => void copy()}>
      <span aria-live="polite">{copied ? "Copied" : label}</span>
    </Button>
  )
}
