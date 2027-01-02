/**
 * Who runs this service. The legal pages, the footer, the sign-up form and
 * security.txt take every name, address and date from here and from nowhere
 * else, so this is the one file to fill in.
 *
 * `null` means that nobody has told us yet. The drafts show a marked gap in
 * its place, and the pages cannot go live while one is left. The sentences
 * bring their own full stop, so a value ends without one.
 *
 * Only server code may import this file. In a client component all of it would
 * be sent to every visitor, published or not.
 *
 * Engineers wrote the texts in `app/legal` from what the code does. A LAWYER
 * HAS TO REVIEW THEM before `published` becomes true.
 */

/** The gap shown for every fact that is still unknown. */
export const FACT_GAPS = {
  legalName: "full legal name of the company",
  address: "postal address",
  register: "register and registration number",
  taxNumber: "VAT or tax number",
  email: "general contact address",
  privacyEmail: "contact address for privacy questions",
  privacyOfficer: "data protection officer, or a note that none is required",
  supervisoryAuthority: "responsible data protection authority",
  governingLaw: "governing law",
  courts: "place of jurisdiction",
  effectiveDate: "date from which this version applies",
  dataLocation: "country and city of the data centre",
  transfers: "basis for transfers to countries outside the EU, or a note that there are none",
  aiTerms:
    "what the contract with the AI provider says about storing the texts and training with them",
  backups: "how often backups are made and how long they are kept",
  logRetention: "how long server logs are kept",
  trashRetention: "how long deleted records can be restored before they are removed for good",
  signInRetention: "how long the entry of an ended sign-in is kept",
  exportPeriod: "how long the data can still be exported after the contract ends",
  prices: "prices, billing period and payment terms",
  availability: "promised availability, or a note that none is promised",
  noticePeriod: "notice period",
  changeNotice: "how long in advance changes are announced",
  liability: "limits of liability",
  breachNotice: "how many hours",
} as const

export type FactName = keyof typeof FACT_GAPS

export type Subprocessor = {
  /** What the company does for us. */
  service: string
  /** Which data it can see. */
  data: string
  name: string | null
  country: string | null
}

export type Company = {
  /**
   * Turns the legal pages on in production, and with them the links in the
   * footer and under the sign-up form. Has no effect while a fact is missing.
   */
  published: boolean
  facts: Record<FactName, string | null>
  subprocessors: Subprocessor[]
  /** Where to report a security problem. Independent of `published`: see `/.well-known/security.txt`. */
  securityEmail: string | null
}

export const COMPANY: Company = {
  published: false,
  securityEmail: null,
  facts: {
    legalName: null,
    address: null,
    register: null,
    taxNumber: null,
    email: null,
    privacyEmail: null,
    privacyOfficer: null, // such as "none is required"
    supervisoryAuthority: null,
    governingLaw: null,
    courts: null,
    effectiveDate: null, // such as "1 March 2027"
    dataLocation: null, // such as "Helsinki, Finland"
    transfers: null, // such as "none"
    aiTerms: null, // such as "texts are deleted after 30 days and never used for training"
    backups: null, // such as "every night, kept for 14 days"
    logRetention: null, // such as "30 days"
    trashRetention: null, // such as "30 days"
    signInRetention: null, // such as "30 days"
    exportPeriod: null, // such as "30 days"
    prices: null,
    availability: null, // such as "We do not promise a certain availability"
    noticePeriod: null, // such as "one month"
    changeNotice: null, // such as "30 days"
    liability: null,
    breachNotice: null, // such as "48 hours"
  },
  // One entry for each job that the product hands to somebody else. Remove the
  // ones this installation does itself, and split the ones it gives to several.
  subprocessors: [
    {
      service: "Servers and database",
      data: "Everything stored in the CRM",
      name: null,
      country: null,
    },
    {
      service: "File storage",
      data: "Uploaded files and email attachments",
      name: null,
      country: null,
    },
    // Only with BACKUP_OFFSITE_ENDPOINT.
    {
      service: "Second copy of the backups",
      data: "Everything stored in the CRM, encrypted before it leaves our server",
      name: null,
      country: null,
    },
    // Only with SENTRY_DSN.
    {
      service: "Collection of error reports",
      data: "What broke and on which page. Email addresses, phone numbers and keys are removed first",
      name: null,
      country: null,
    },
    {
      service: "Delivery of the emails the service sends itself",
      data: "Address of the recipient and the text of the email, such as an invitation or a sign-in link",
      name: null,
      country: null,
    },
    {
      service: "AI model behind Wax, AI agents and call insights",
      data: "Questions, and the records and conversations needed to answer them. Nothing while nobody uses these features",
      name: null,
      country: null,
    },
  ],
}

/** What still has to be filled in before the pages can go live. */
export function missingFacts(company: Company = COMPANY): string[] {
  const facts = (Object.keys(FACT_GAPS) as FactName[]).filter((name) => !company.facts[name])
  const partners = company.subprocessors.filter((partner) => !partner.name || !partner.country)
  return [...facts.map((name) => FACT_GAPS[name]), ...partners.map((partner) => partner.service)]
}

/** May visitors see the legal pages? Everything that links to them has to ask. */
export function legalIsPublic(company: Company = COMPANY): boolean {
  return company.published && missingFacts(company).length === 0
}

export const LEGAL_PAGES = [
  {
    href: "/legal/terms",
    title: "Terms of service",
    description: "The rules for using Unsealed CRM.",
  },
  {
    href: "/legal/privacy",
    title: "Privacy policy",
    description: "Which personal data Unsealed CRM processes, why, and what your rights are.",
  },
  {
    href: "/legal/cookies",
    title: "Cookies",
    description: "What Unsealed CRM stores in your browser. There are no tracking cookies.",
  },
  {
    href: "/legal/subprocessors",
    title: "Sub-processors",
    description: "The companies that process data for Unsealed CRM.",
  },
  {
    href: "/legal/data-processing",
    title: "Data processing agreement",
    description: "How Unsealed CRM processes personal data on behalf of its customers.",
  },
] as const

export type LegalHref = (typeof LEGAL_PAGES)[number]["href"]
