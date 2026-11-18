import { notFound, redirect } from "next/navigation"
import { ActionLink, PageHeader } from "@/components/page"

/**
 * Future-module catch-all. Every shell route from spec 00 renders a
 * "coming soon" card until its module agent ships a concrete `page.tsx`
 * (concrete pages take precedence over this dynamic route automatically).
 */
const TITLES: Record<string, { title: string; spec: string }> = {
  people: { title: "People", spec: "06-people" },
  companies: { title: "Companies", spec: "07-companies" },
  leads: { title: "Leads", spec: "08-leads" },
  deals: { title: "Deals", spec: "09-deals" },
  activities: { title: "Activities", spec: "11-activities" },
  tasks: { title: "Tasks", spec: "12-tasks" },
  calendar: { title: "Calendar", spec: "13-calendar" },
  inbox: { title: "Unified Inbox", spec: "15-unified-inbox" },
  email: { title: "Email", spec: "14-email" },
  whatsapp: { title: "WhatsApp", spec: "16-whatsapp" },
  calling: { title: "Calling", spec: "17-calling" },
  products: { title: "Products", spec: "18-products" },
  quotes: { title: "Quotes", spec: "19-quotes" },
  invoices: { title: "Invoices", spec: "20-invoices-payments" },
  tickets: { title: "Tickets", spec: "21-support" },
  "knowledge-base": { title: "Knowledge Base", spec: "22-knowledge-base" },
  forms: { title: "Forms", spec: "23-forms" },
  automation: { title: "Automation", spec: "25-automation" },
  reports: { title: "Reports", spec: "26-reports" },
  analytics: { title: "Dashboards & Analytics", spec: "27-dashboards" },
  search: { title: "Search", spec: "28-search" },
  "import-export": { title: "Import / Export", spec: "30-import-export" },
  integrations: { title: "Integrations", spec: "31-integrations" },
  ai: { title: "Wax", spec: "34-ai-assistant" },
  settings: { title: "Settings", spec: "40-settings-security-compliance" },
}

export default async function SectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params
  // Analytics shipped as Dashboards; old links land on the real page.
  if (section === "analytics") redirect("/app/dashboards")
  const entry = TITLES[section]
  if (!entry) notFound()
  return (
    <div className="mx-auto max-w-[1440px]">
      <PageHeader title={entry.title} />

      <section className="relative overflow-hidden rounded-card bg-surface-1 px-6 py-14 text-center shadow-card md:py-20">
        <span
          aria-hidden="true"
          className="hatch pointer-events-none absolute inset-x-0 top-0 h-24 opacity-60 [mask-image:linear-gradient(to_bottom,black,transparent)]"
        />
        <div className="relative mx-auto flex max-w-md flex-col items-center">
          <span
            aria-hidden="true"
            className="flex h-16 w-16 items-center justify-center rounded-full bg-volt text-volt-ink"
          >
            <svg
              viewBox="0 0 24 24"
              className="h-7 w-7"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M12 3v3M12 18v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M3 12h3M18 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" />
            </svg>
          </span>
          <p className="mt-5 text-[22px] font-light tracking-[-0.02em] text-ink-primary">
            Coming soon
          </p>
          <p className="mt-2 text-sm text-ink-secondary">
            The {entry.title} module hasn&apos;t been implemented yet. See spec {entry.spec} for
            scope.
          </p>
          <ActionLink href="/app/dashboard" className="mt-6">
            Back to dashboard
          </ActionLink>
        </div>
      </section>
    </div>
  )
}
