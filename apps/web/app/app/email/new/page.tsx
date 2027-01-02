"use client"

import { useRouter } from "next/navigation"
import { FormPage, PageHeader } from "@/components/page"
import { EmailComposer } from "../composer"
import { RequireWorkspaceAccess } from "@/components/access-gate"
import { RequireChannel } from "@/components/channel-notice"

/** Compose a new email. Replies live on the thread page instead. */
function NewEmailForm() {
  const router = useRouter()

  return (
    <FormPage>
      <PageHeader
        back={{ href: "/app/email", label: "Email" }}
        title="New email"
        description="Write to one or more people. Replies land back in this thread."
      />
      <RequireChannel channel="email">
        <EmailComposer
          onCancel={() => router.push("/app/email")}
          onSent={(sent) => router.push(`/app/email/${sent.message.threadId}`)}
        />
      </RequireChannel>
    </FormPage>
  )
}

export default function NewEmailPage() {
  return (
    <RequireWorkspaceAccess action="send_external" title="New email" eyebrow="Engage">
      <NewEmailForm />
    </RequireWorkspaceAccess>
  )
}
