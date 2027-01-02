import Link from "next/link"
import { Fact, LegalPage, LegalSection, legalMetadata } from "@/components/legal"

export const metadata = legalMetadata("/legal/terms")

// DRAFT, to be reviewed by a lawyer.
export default function TermsPage() {
  return (
    <LegalPage
      href="/legal/terms"
      intro={
        <>
          These terms apply between you and <Fact name="legalName" />, <Fact name="address" />{" "}
          (&ldquo;we&rdquo;), when you use Unsealed CRM. If you sign up for a company, you confirm
          that you may accept them in its name.
        </>
      }
    >
      <LegalSection title="1. What you get">
        <p>
          Unsealed CRM is software for managing contacts, sales and customer conversations. We run
          it on our servers, and you use it in your browser. You may use it for your own business as
          long as this contract runs. You may not resell it or copy the software.
        </p>
        <p>
          We keep developing the product and may change or remove features. If a change takes away
          something important for you, you can end the contract at the time it happens.
        </p>
      </LegalSection>
      <LegalSection title="2. Your account">
        <ul>
          <li>Give correct details when you sign up, and keep your password to yourself.</li>
          <li>Every person needs their own account.</li>
          <li>
            The owner of a workspace decides who is invited, what each person may see and do, and is
            responsible for what the members do there.
          </li>
          <li>
            Tell us at once if you think that somebody else has access to your account:{" "}
            <Fact name="email" />.
          </li>
        </ul>
      </LegalSection>
      <LegalSection title="3. Your data">
        <p>
          What you enter stays yours. We use it only to provide the service to you, to keep it
          secure and to meet our legal duties. You are responsible for being allowed to store it,
          for example for having a reason to keep the contact details of a person.
        </p>
        <p>
          For personal data that you store about others, the{" "}
          <Link href="/legal/data-processing">data processing agreement</Link> is part of these
          terms. How we handle your own data is described in the{" "}
          <Link href="/legal/privacy">privacy policy</Link>.
        </p>
      </LegalSection>
      <LegalSection title="4. What is not allowed">
        <ul>
          <li>Breaking the law, or the rights of others.</li>
          <li>Sending advertising to people who have not agreed to it.</li>
          <li>Storing or spreading malware, or trying to reach data of other customers.</li>
          <li>Overloading the service, or working around its limits.</li>
        </ul>
        <p>
          If this happens, we may block the workspace until it is resolved. We tell you before we do
          it, unless waiting would cause damage.
        </p>
      </LegalSection>
      <LegalSection title="5. Wax and other AI features">
        <p>
          Wax, AI agents and call insights use an AI model that is run by another company (see{" "}
          <Link href="/legal/subprocessors">sub-processors</Link>). Their answers can be wrong or
          incomplete. Check them before you rely on them, above all before decisions that affect
          people.
        </p>
        <p>
          AI agents can only propose changes, and a person approves them, unless your workspace has
          allowed certain changes without approval. Use of the AI features can be limited per month.
        </p>
      </LegalSection>
      <LegalSection title="6. Services you connect">
        <p>
          If you connect other services, such as an email provider, your contract with that provider
          applies to them. We are not responsible for what they do or for their outages.
        </p>
      </LegalSection>
      <LegalSection title="7. Availability and support">
        <p>
          <Fact name="availability" />. You reach our support at <Fact name="email" />.
        </p>
      </LegalSection>
      <LegalSection title="8. Price and payment">
        <p>
          <Fact name="prices" />.
        </p>
      </LegalSection>
      <LegalSection title="9. Ending the contract">
        <p>
          You and we can end the contract with a notice period of <Fact name="noticePeriod" />. For
          an important reason, such as a serious breach of these terms, either side can end it at
          once. After the end you can still get your data for <Fact name="exportPeriod" />. Then we
          delete it, unless the law requires us to keep it.
        </p>
      </LegalSection>
      <LegalSection title="10. Liability">
        <p>
          <Fact name="liability" />.
        </p>
      </LegalSection>
      <LegalSection title="11. Changes to these terms">
        <p>
          We tell you about changes by email <Fact name="changeNotice" /> before they apply. If you
          do not agree, you can end the contract before that day.
        </p>
      </LegalSection>
      <LegalSection title="12. Law and courts">
        <p>
          The contract is governed by: <Fact name="governingLaw" />. Courts: <Fact name="courts" />.
          If a part of these terms is invalid, the rest still applies.
        </p>
      </LegalSection>
      <LegalSection title="Who we are">
        <p>
          <Fact name="legalName" />, <Fact name="address" />. Registered: <Fact name="register" />.
          Tax number: <Fact name="taxNumber" />. Contact: <Fact name="email" />.
        </p>
      </LegalSection>
    </LegalPage>
  )
}
