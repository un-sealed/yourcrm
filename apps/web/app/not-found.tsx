import { BrandMark } from "@/components/brand-mark"
import { ActionLink } from "@/components/page"
import { PAGE_ICONS } from "@/components/page-icons"
import { ReferenceLine } from "@/components/page-error"
import { notFoundReference } from "@/lib/server/unknown-address"

/** An unknown address outside the app, where the visitor may not even have an account. */
export default async function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-4 py-10">
      <div className="flex w-full flex-col items-center rounded-card bg-surface-1 px-6 py-12 text-center shadow-card sm:px-8">
        <BrandMark className="h-12 w-12" />
        <p className="mt-6 text-[54px] font-light leading-none tracking-[-0.04em] text-ink-primary">
          404
        </p>
        <h1 className="mt-3 text-[20px] font-semibold text-ink-primary">Page not found</h1>
        <p className="mt-1.5 text-sm text-ink-secondary">
          There is no page at this address. It may have moved, or the link is incomplete.
        </p>
        <ActionLink href="/" icon={PAGE_ICONS.back} className="mb-6 mt-7">
          Go to the start page
        </ActionLink>
        <ReferenceLine
          reference={await notFoundReference()}
          intro="If a link brought you here, tell us this code:"
        />
      </div>
    </main>
  )
}
