"use client"

import { PageHeader } from "@/components/page"
import { AiSettings } from "./ai-settings"

export default function SystemAiPage() {
  return (
    <>
      <PageHeader
        eyebrow="System admin"
        title="AI provider"
        description="Choose the AI endpoint and model the whole installation uses. Workspace owners and admins can't see or change this."
      />
      <AiSettings />
    </>
  )
}
