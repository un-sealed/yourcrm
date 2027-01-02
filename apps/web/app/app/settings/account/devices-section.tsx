"use client"

import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Badge, Button, ErrorState, Skeleton, toast } from "@unsealed-crm/ui"
import { FormSection } from "@/components/page"
import { apiFetch } from "@/lib/api-client"
import { problemText } from "@/lib/problem-text"
import { InsetRow } from "../admin-kit"
import { formatSettingsTimestamp } from "../types"
import { DEVICES_KEY, useDevices, type SignedInDevice } from "./account-data"

/** Everywhere this person is signed in, and a way to end it there. */
export function DevicesSection() {
  const client = useQueryClient()
  const devices = useDevices()
  const end = useMutation({
    /** One device, or every one except this. */
    mutationFn: (device: SignedInDevice | "others") =>
      device === "others"
        ? apiFetch("/api/v1/auth/sessions/sign-out-others", { method: "POST" })
        : apiFetch(`/api/v1/auth/sessions/${device.id}`, { method: "DELETE" }),
    onSuccess: (_, device) =>
      toast({
        title: device === "others" ? "You are signed out everywhere else" : "Signed out there",
        tone: "success",
      }),
    onError: (error) =>
      toast({ title: "That didn't work", description: problemText(error), tone: "error" }),
    // Also after a failure: that device may have been signed out in the meantime.
    onSettled: () => client.invalidateQueries({ queryKey: DEVICES_KEY }),
  })

  const others = devices.data?.filter((device) => !device.current) ?? []
  return (
    <FormSection
      title="Where you're signed in"
      description="If you don't recognise one, sign it out and change your password."
    >
      {devices.data ? (
        <>
          <ul className="flex flex-col gap-2">
            {devices.data.map((device) => (
              <InsetRow key={device.id}>
                <div className="min-w-0">
                  <div className="truncate font-semibold text-ink-primary">{device.device}</div>
                  <div className="text-xs text-ink-muted">
                    {device.current
                      ? "In use now"
                      : `Last used ${formatSettingsTimestamp(device.lastUsedAt)}`}{" "}
                    · signed in {formatSettingsTimestamp(device.createdAt)}
                  </div>
                </div>
                {device.current ? (
                  <Badge tone="success">This device</Badge>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Sign out ${device.device}`}
                    disabled={end.isPending}
                    onClick={() => end.mutate(device)}
                  >
                    Sign out
                  </Button>
                )}
              </InsetRow>
            ))}
          </ul>
          {others.length > 0 ? (
            <div>
              <Button
                variant="outline"
                disabled={end.isPending}
                onClick={() => end.mutate("others")}
              >
                Sign out everywhere else
              </Button>
            </div>
          ) : (
            <p className="text-[13px] text-ink-muted">You are signed in nowhere else.</p>
          )}
        </>
      ) : devices.isError ? (
        <ErrorState
          message="We couldn't load where you're signed in."
          onRetry={() => void devices.refetch()}
        />
      ) : (
        <Skeleton className="h-[60px] w-full rounded-[16px]" aria-label="Loading devices" />
      )}
    </FormSection>
  )
}
