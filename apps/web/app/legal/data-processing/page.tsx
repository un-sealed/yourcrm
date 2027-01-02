import Link from "next/link"
import { Fact, LegalPage, LegalSection, legalMetadata } from "@/components/legal"

export const metadata = legalMetadata("/legal/data-processing")

// DRAFT, to be reviewed by a lawyer. Annex 2 lists measures that exist in the code today:
// packages/auth (password and session hashes), packages/permissions and the repositories (access by
// role and workspace), packages/database (encrypted keys, audit log), the rate limits of the API and
// the page security policy. Add one only when it is really there.
export default function DataProcessingPage() {
  return (
    <LegalPage
      href="/legal/data-processing"
      intro={
        <>
          This agreement under Article 28 of the GDPR applies between you, the customer, as the
          controller and <Fact name="legalName" /> as the processor. It is part of the{" "}
          <Link href="/legal/terms">terms of service</Link> and covers the personal data that you
          store in Unsealed CRM.
        </>
      }
    >
      <LegalSection title="1. Subject and duration">
        <p>
          We process personal data in order to provide Unsealed CRM to you, as long as the contract
          runs and until the data is deleted afterwards. Annex 1 describes the data.
        </p>
      </LegalSection>
      <LegalSection title="2. Your instructions">
        <p>
          We process the data only as you instruct us: through these terms, through the settings of
          your workspace and through what your members do in it. If we think that an instruction
          breaks the law, we tell you. If a law obliges us to process data in another way, we tell
          you first, unless that law forbids it.
        </p>
      </LegalSection>
      <LegalSection title="3. Confidentiality">
        <p>
          Only people who need the data for their work have access to it, and they have committed
          themselves to confidentiality.
        </p>
      </LegalSection>
      <LegalSection title="4. Security">
        <p>
          We take the measures in Annex 2. We may replace a measure with a better one, but never
          lower the level of protection.
        </p>
      </LegalSection>
      <LegalSection title="5. Other processors">
        <p>
          You agree that we use the companies listed under{" "}
          <Link href="/legal/subprocessors">sub-processors</Link>. They have the same duties as we
          have here, and we answer for what they do. We announce a new company{" "}
          <Fact name="changeNotice" /> in advance. You can object within that time for a good
          reason. If we find no solution, you can end the contract.
        </p>
      </LegalSection>
      <LegalSection title="6. Help with your duties">
        <ul>
          <li>
            If a person asks for access, correction or deletion, you can do most of it in the CRM
            yourself. We help with the rest. If such a request reaches us, we pass it on to you.
          </li>
          <li>We help you with impact assessments and questions from authorities.</li>
          <li>
            If personal data is lost or gets into the wrong hands, we tell you within{" "}
            <Fact name="breachNotice" /> after we learn of it, with everything we know.
          </li>
        </ul>
      </LegalSection>
      <LegalSection title="7. Proof">
        <p>
          We give you the information that proves that we keep to this agreement, and allow checks
          by you or by an auditor you choose. Please announce a check early enough. It must not put
          the data of other customers at risk.
        </p>
      </LegalSection>
      <LegalSection title="8. Where data is processed">
        <p>
          <Fact name="dataLocation" />. Other countries: <Fact name="transfers" />.
        </p>
      </LegalSection>
      <LegalSection title="9. After the contract">
        <p>
          You can get a copy of your data for <Fact name="exportPeriod" /> after the contract ends.
          Then we delete it. Copies in backups disappear when those are replaced:{" "}
          <Fact name="backups" />. We keep only what the law obliges us to keep.
        </p>
      </LegalSection>
      <LegalSection title="Annex 1. The data">
        <ul>
          <li>
            <strong>Whose:</strong> your contacts, customers, leads and business partners, people
            who book appointments, fill in your forms or use your customer portal, and the members
            of your workspace.
          </li>
          <li>
            <strong>Which:</strong> names, contact details, job titles, notes, tasks and
            appointments, emails, messages and calls with their transcripts, support requests,
            quotes and invoices, files, answers in forms, and anything else you enter. With form
            answers we store a hash of the sender&apos;s IP address and the name of the browser, to
            stop abuse.
          </li>
          <li>
            <strong>What happens with it:</strong> storing, showing, searching, sending and
            deleting, and sending parts of it to an AI provider when somebody uses an AI feature.
          </li>
          <li>
            <strong>Not meant for it:</strong> special categories of data, such as health data. Do
            not store them unless we have agreed on it.
          </li>
        </ul>
      </LegalSection>
      <LegalSection title="Annex 2. Security measures">
        <ul>
          <li>Connections to the service are encrypted (HTTPS).</li>
          <li>
            Passwords are stored only as Argon2id hashes and session keys only as SHA-256 hashes.
          </li>
          <li>
            The server checks every action against the role of the person. Each workspace can reach
            only its own records.
          </li>
          <li>Keys for connected services are stored encrypted (AES-256-GCM).</li>
          <li>Repeated wrong passwords and floods of requests are refused.</li>
          <li>Every person can protect their account with two-step sign-in.</li>
          <li>
            Important changes are recorded in an audit log. Entries are added to it and not changed.
          </li>
          <li>
            Pages load no scripts from other companies, and the browser is told to refuse them.
          </li>
          <li>
            Backups: <Fact name="backups" />.
          </li>
        </ul>
      </LegalSection>
      <LegalSection title="Annex 3. Other processors">
        <p>
          The current list is under <Link href="/legal/subprocessors">sub-processors</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  )
}
