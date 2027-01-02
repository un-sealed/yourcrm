import { LegalPage, LegalSection, LegalTable, legalMetadata } from "@/components/legal"

export const metadata = legalMetadata("/legal/cookies")

// DRAFT, to be reviewed by a lawyer. Keep the two lists in step with the code: the cookies are set
// in packages/auth/src/cookies.ts and apps/api/src/routes/modules/portal.ts, and everything else
// is a localStorage or sessionStorage key in apps/web, or a cache in apps/web/public/sw.js.
export default function CookiesPage() {
  return (
    <LegalPage
      href="/legal/cookies"
      intro="Unsealed CRM only stores what it needs to work. There is no advertising, no analytics service and no tracking, and nothing on our pages is loaded from other companies. That is why you do not see a cookie banner."
    >
      <LegalSection title="Cookies">
        <p>
          Cookies keep you signed in. Scripts on the page cannot read them, and they are only sent
          to us.
        </p>
        <LegalTable
          caption="Cookies"
          columns={["Name", "What it is for", "How long it stays"]}
          rows={[
            [
              "unsealed_crm_session",
              "Keeps members signed in",
              "30 days after signing in, or until you sign out",
            ],
            [
              "unsealed_crm_portal_session",
              "Keeps customers signed in to the customer portal. Nobody else gets it",
              "12 hours after signing in, or until you sign out",
            ],
          ]}
        />
      </LegalSection>
      <LegalSection title="Other data in your browser">
        <p>
          These entries stay on your device. We do not receive them. You can delete them at any time
          by clearing the data of this website in your browser.
        </p>
        <LegalTable
          caption="Other data in your browser"
          columns={["What", "What it is for", "How long it stays"]}
          rows={[
            ["Light or dark", "Remembers how you want the pages to look", "Until you clear it"],
            [
              "Recently opened records",
              "Shows them again in the search. Contains their names",
              "Until you clear it",
            ],
            [
              "Saved views and open menus",
              "Remembers how you arranged lists and the navigation",
              "Until you clear it",
            ],
            [
              "Pages you have visited",
              "Shows them again when you are offline. Can contain records you have opened",
              "Until a new version replaces it, or you clear it",
            ],
            [
              "Time of the last automatic reload",
              "Prevents a page from reloading again and again after an update",
              "Until you close the tab",
            ],
          ]}
        />
        <p>
          On a computer that you share with others, sign out and clear the data of this website when
          you are done.
        </p>
      </LegalSection>
    </LegalPage>
  )
}
