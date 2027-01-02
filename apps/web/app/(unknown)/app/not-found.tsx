import { ActionLink, Card } from "@/components/page"
import { PAGE_ICONS } from "@/components/page-icons"
import { ReferenceLine } from "@/components/page-error"
import { notFoundReference } from "@/lib/server/unknown-address"

/** An unknown address inside the app. The shell stays, so the navigation is at hand. */
export default async function AppNotFound() {
  return (
    <div className="mx-auto max-w-[1440px]">
      <Card className="flex flex-col items-center py-14 text-center md:py-20">
        <p className="text-[54px] font-light leading-none tracking-[-0.04em] text-ink-primary">
          404
        </p>
        <h1 className="mt-3 text-[20px] font-semibold text-ink-primary">Page not found</h1>
        <p className="mt-1.5 max-w-sm text-sm text-ink-secondary">
          There is no page at this address. It may have moved, or the link is incomplete.
        </p>
        <ActionLink href="/app/dashboard" icon={PAGE_ICONS.back} className="mb-6 mt-7">
          Back to dashboard
        </ActionLink>
        <ReferenceLine
          reference={await notFoundReference()}
          intro="If a link brought you here, tell us this code:"
        />
      </Card>
    </div>
  )
}
