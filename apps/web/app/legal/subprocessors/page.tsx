import Link from "next/link"
import { Fact, Gap, LegalPage, LegalSection, LegalTable, legalMetadata } from "@/components/legal"
import { COMPANY } from "@/lib/company"

export const metadata = legalMetadata("/legal/subprocessors")

// DRAFT, to be reviewed by a lawyer. The list itself is in lib/company.ts.
export default function SubprocessorsPage() {
  return (
    <LegalPage
      href="/legal/subprocessors"
      intro="These companies process data for us so that Unsealed CRM can work. Each of them may use the data only for its task and is bound by a contract with us."
    >
      <LegalSection title="Who does what">
        <LegalTable
          caption="Sub-processors"
          columns={["Task", "Data", "Company", "Country"]}
          rows={COMPANY.subprocessors.map((partner) => [
            partner.service,
            partner.data,
            partner.name ?? <Gap>name of the company</Gap>,
            partner.country ?? <Gap>country</Gap>,
          ])}
        />
      </LegalSection>
      <LegalSection title="Services you connect yourself">
        <p>
          A workspace can connect its own services, such as an email provider, or send events to an
          address of its choice. Those companies work for you and not for us, so they are not on
          this list.
        </p>
      </LegalSection>
      <LegalSection title="Changes">
        <p>
          We announce a new company on this page and by email to the owners of every workspace,{" "}
          <Fact name="changeNotice" /> before it starts. How to object is described in the{" "}
          <Link href="/legal/data-processing">data processing agreement</Link>.
        </p>
      </LegalSection>
    </LegalPage>
  )
}
