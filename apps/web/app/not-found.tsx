import { BrandMark } from "@/components/sidebar"
import { ActionLink, PAGE_ICONS } from "@/components/page"

export default function NotFound() {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-4 py-10">
      <div className="flex w-full flex-col items-center rounded-card bg-surface-1 px-6 py-12 text-center shadow-card sm:px-8">
        <BrandMark className="h-12 w-12" />
        <p className="mt-6 text-[54px] font-light leading-none tracking-[-0.04em] text-ink-primary">
          404
        </p>
        <h1 className="mt-3 text-[20px] font-semibold text-ink-primary">Page not found</h1>
        <p className="mt-1.5 text-sm text-ink-secondary">
          The page you asked for doesn&apos;t exist.
        </p>
        <ActionLink href="/app/dashboard" icon={PAGE_ICONS.back} className="mt-7">
          Back to dashboard
        </ActionLink>
      </div>
    </div>
  )
}
