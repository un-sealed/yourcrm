"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { ApiError, apiFetch } from "@/lib/api-client"
import { problemText } from "@/lib/problem-text"
import { CURRENT_USER_KEY, useCurrentUser } from "@/lib/use-me"

/**
 * Quiet reminder for people who have not confirmed their address yet. They can look around and
 * work, but not write to anybody outside. Never shown while this installation cannot send mail.
 */
export function ConfirmEmailBanner() {
  const me = useCurrentUser().data
  const client = useQueryClient()
  const resend = useMutation({
    mutationFn: () => apiFetch("/api/v1/auth/email/resend", { method: "POST" }),
    onError: (error) => {
      if (error instanceof ApiError && error.code === "EMAIL_ALREADY_VERIFIED") {
        void client.invalidateQueries({ queryKey: CURRENT_USER_KEY })
      }
    },
  })

  if (!me?.needsEmailConfirmation) return null
  return (
    <div
      role="status"
      className="mx-1 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-[14px] bg-surface-1 px-4 py-2 text-center text-xs text-ink-secondary md:mx-3"
    >
      <span>
        {resend.isError
          ? problemText(resend.error)
          : resend.isSuccess
            ? `We sent the link again to ${me.email}. Nothing there? Look in your spam folder.`
            : `Confirm your email to invite people and send email. We sent a link to ${me.email}.`}
      </span>
      {resend.isSuccess ? null : (
        <button
          type="button"
          disabled={resend.isPending}
          onClick={() => resend.mutate()}
          className="font-semibold text-ink-primary underline-offset-4 hover:underline disabled:opacity-50"
        >
          {resend.isPending ? "Sending…" : "Send it again"}
        </button>
      )}
    </div>
  )
}
