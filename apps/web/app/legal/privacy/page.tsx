import Link from "next/link"
import { Fact, LegalPage, LegalSection, LegalTable, legalMetadata } from "@/components/legal"

export const metadata = legalMetadata("/legal/privacy")

// DRAFT, to be reviewed by a lawyer. What it says about the product was read from the code: sessions
// and passwords in packages/auth, logs in infrastructure/caddy/Caddyfile (every request, with the IP address),
// apps/api/src/middleware/logger.ts and apps/web/lib/report-error.ts,
// form answers in packages/crm/src/forms, AI in packages/crm/src/ai-assistant. Change both together.
export default function PrivacyPage() {
  return (
    <LegalPage
      href="/legal/privacy"
      intro="This page explains which personal data Unsealed CRM processes, why, and what you can do about it."
    >
      <LegalSection title="Who is responsible">
        <p>
          <Fact name="legalName" />, <Fact name="address" />. Questions about privacy:{" "}
          <Fact name="privacyEmail" />. Data protection officer: <Fact name="privacyOfficer" />.
        </p>
        <p>
          <strong>Your own account and this website:</strong> we are responsible for this data, and
          this page applies.
        </p>
        <p>
          <strong>Data that a company stores in its workspace,</strong> such as its contacts, emails
          and notes: that company is responsible, and we only process the data on its behalf, under
          the <Link href="/legal/data-processing">data processing agreement</Link>. The same applies
          to its booking pages, forms and customer portal. If you have questions about that data,
          please ask the company.
        </p>
      </LegalSection>
      <LegalSection title="What we process">
        <LegalTable
          caption="What we process"
          columns={["Data", "Why", "Legal basis (GDPR)"]}
          rows={[
            [
              "Your account: name, email address, password and recovery codes (stored only as hashes that nobody can read back), the key of your two-step sign-in if you use it (stored encrypted), workspaces and roles",
              "To give you access and to show colleagues who did what",
              "Contract, Art. 6(1)(b)",
            ],
            [
              "Every sign-in: time and the name your browser gives itself",
              "To keep you signed in and to let you recognise a sign-in that was not yours",
              "Contract, Art. 6(1)(b)",
            ],
            [
              "How many requests and wrong passwords came from your IP address, for a short time",
              "To stop attacks on accounts and floods of requests",
              "Legitimate interest in a secure service, Art. 6(1)(f)",
            ],
            [
              "Server logs: for each request the time, your IP address, the name your browser gives itself, the page or file and the result. When something fails, also a technical description",
              "To find errors and attacks",
              "Legitimate interest in a working service, Art. 6(1)(f)",
            ],
            [
              "Error reports from your browser: the page, the version and a technical description. Email addresses, long numbers and quoted text are removed first",
              "To repair errors",
              "Legitimate interest in a working service, Art. 6(1)(f)",
            ],
            [
              "Messages you send us",
              "To answer you",
              "Contract, Art. 6(1)(b), or legitimate interest, Art. 6(1)(f)",
            ],
          ]}
        />
        <p>
          We send emails only about your account and your work in the CRM, such as invitations and
          password resets. They contain no tracking images.
        </p>
      </LegalSection>
      <LegalSection title="No tracking">
        <p>
          We use no advertising, no analytics services and no tracking cookies. What we store in
          your browser is listed under <Link href="/legal/cookies">cookies</Link>.
        </p>
      </LegalSection>
      <LegalSection title="Wax and other AI features">
        <p>
          When somebody in a workspace asks Wax something, runs an AI agent or has a conversation
          analysed, we send the question and the records and messages needed for the answer to an AI
          provider. They can contain names, contact details and the text of conversations. An agent
          that was set to react to events also runs without anybody pressing a button. Nothing is
          sent while nobody uses these features.
        </p>
        <p>
          Questions and answers are stored in the workspace, so that they can be read again, until
          somebody deletes them. We do not train AI models with your data. The contract with the
          provider says: <Fact name="aiTerms" />.
        </p>
      </LegalSection>
      <LegalSection title="Who receives data">
        <p>
          Companies that work for us, listed under{" "}
          <Link href="/legal/subprocessors">sub-processors</Link>, services that a workspace has
          connected itself, and authorities if the law obliges us. We do not sell data.
        </p>
      </LegalSection>
      <LegalSection title="Where data is stored">
        <p>
          <Fact name="dataLocation" />. Other countries: <Fact name="transfers" />.
        </p>
      </LegalSection>
      <LegalSection title="How long we keep it">
        <ul>
          <li>Account: as long as you have it.</li>
          <li>
            Sign-ins end after 30 days, after 14 days without use, or when you sign out. In the
            customer portal: after 12 hours, or when the visitor signs out. Their entries are kept
            after that for: <Fact name="signInRetention" />.
          </li>
          <li>
            Server logs: <Fact name="logRetention" />.
          </li>
          <li>
            Records and chats with Wax that somebody deletes: hidden at once, removed for good after{" "}
            <Fact name="trashRetention" />.
          </li>
          <li>
            Backups: <Fact name="backups" />.
          </li>
          <li>Invoices and other documents: as long as the law requires.</li>
        </ul>
      </LegalSection>
      <LegalSection title="Your rights">
        <p>
          You can ask us for a copy of your data, and ask us to correct it, to delete it, to limit
          its use or to hand it over in a common format. You can object to processing that is based
          on our legitimate interest. Write to <Fact name="privacyEmail" />.
        </p>
        <p>
          You can also complain to a data protection authority. Ours is{" "}
          <Fact name="supervisoryAuthority" />.
        </p>
        <p>
          You do not have to give us your data, but without a name, an email address and a password
          we cannot create an account. We make no automated decisions that have legal effects for
          you.
        </p>
      </LegalSection>
      <LegalSection title="Changes">
        <p>
          When this page changes, the new date is at the top. We tell members about important
          changes by email.
        </p>
      </LegalSection>
    </LegalPage>
  )
}
