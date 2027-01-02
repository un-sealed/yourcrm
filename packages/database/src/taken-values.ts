import { isUniqueViolation } from "./postgres-errors"

/** What to tell somebody whose value is already in use, and which input it belongs to. */
export type TakenValue = { message: string; field?: string }

/**
 * Every unique rule a person can run into, by the name of its index. Names
 * are part of the contract: a rule that is missing here answers 500, which
 * `taken-values.test.ts` prevents for new ones.
 */
export const TAKEN_VALUES: Readonly<Record<string, TakenValue>> = {
  ai_agents_name_idx: { field: "name", message: "An agent with this name already exists." },
  ai_policies_scope_idx: {
    field: "action",
    message: "There is already a policy for this action. Change that one instead.",
  },
  app_installations_workspace_app_uidx: { message: "This app is already installed." },
  booking_links_slug_uidx: {
    field: "slug",
    message: "This address is already in use. Please choose another one.",
  },
  calendar_event_attendees_email_uidx: {
    field: "attendees",
    message: "Each person can be invited only once.",
  },
  calendar_event_attendees_user_uidx: {
    field: "attendees",
    message: "Each person can be invited only once.",
  },
  company_addresses_company_label_uidx: {
    field: "addresses",
    message: "Each address of a company needs its own label.",
  },
  cs_accounts_workspace_company_uidx: {
    field: "companyId",
    message: "This company already has a customer success account.",
  },
  custom_field_definitions_workspace_object_key_uidx: {
    field: "key",
    message: "A field with this key already exists.",
  },
  custom_object_definitions_workspace_slug_uidx: {
    field: "slug",
    message: "An object with this address already exists.",
  },
  email_participants_unique_uidx: {
    field: "to",
    message: "The same address is listed twice.",
  },
  forms_public_id_uidx: {
    field: "publicId",
    message: "This form address is already in use. Please choose another one.",
  },
  integration_connections_account_uidx: { message: "This account is already connected." },
  invoices_workspace_number_uidx: {
    field: "number",
    message: "An invoice with this number already exists.",
  },
  kb_articles_slug_uidx: {
    field: "slug",
    message: "An article with this address already exists.",
  },
  kb_categories_slug_uidx: {
    field: "slug",
    message: "A category with this address already exists.",
  },
  marketing_segments_workspace_name_uidx: {
    field: "name",
    message: "A segment with this name already exists.",
  },
  marketplace_apps_key_uidx: { message: "An app with this id already exists." },
  memberships_workspace_id_user_id_key: {
    field: "email",
    message: "This person is already a member.",
  },
  person_emails_person_email_uidx: {
    field: "emails",
    message: "The same email address is listed twice.",
  },
  person_phones_person_phone_uidx: {
    field: "phones",
    message: "The same phone number is listed twice.",
  },
  portal_access_grants_identity_scope_uidx: {
    message: "This person already has access to that.",
  },
  portal_identities_workspace_email_uidx: {
    field: "email",
    message: "Somebody with this email address already has portal access.",
  },
  product_prices_product_currency_uidx: {
    field: "prices",
    message: "There can be one price per currency.",
  },
  products_workspace_sku_uidx: {
    field: "sku",
    message: "A product with this SKU already exists.",
  },
  quotes_workspace_number_uidx: {
    field: "number",
    message: "A quote with this number already exists.",
  },
  relationships_edge_uidx: { message: "These two are already linked this way." },
  sequence_enrollments_person_uidx: {
    field: "personId",
    message: "This person is already in the sequence.",
  },
  tags_workspace_name_uidx: { field: "name", message: "A tag with this name already exists." },
  team_members_team_membership_uidx: { message: "This person is already in the team." },
  // The address is made from the name, which is all the form asks for.
  teams_workspace_slug_uidx: {
    field: "name",
    message: "A team with this name already exists.",
  },
  users_email_key: { field: "email", message: "This email address is already in use." },
  webhook_subscriptions_name_uidx: {
    field: "name",
    message: "A webhook with this name already exists.",
  },
  whatsapp_templates_name_uidx: {
    field: "name",
    message: "A template with this name and language already exists.",
  },
  workspace_invites_pending_email_uidx: {
    field: "email",
    message: "This person has already been invited.",
  },
  workspaces_slug_key: {
    field: "slug",
    message: "This address is already in use. Please choose another one.",
  },
}

/**
 * What to answer when a write was refused because a value is taken, or null
 * for every other error. Also null when our own keys collide (the id of an
 * event that is processed twice): nobody can fix that by typing something
 * else, so it must stay a visible failure.
 */
export function takenValueOf(err: unknown): TakenValue | null {
  if (!isUniqueViolation(err)) return null
  const constraint = constraintNameOf(err)
  if (constraint === null || !Object.hasOwn(TAKEN_VALUES, constraint)) return null
  return TAKEN_VALUES[constraint] ?? null
}

/** postgres.js names the violated index in `constraint_name`; drizzle keeps that error in `cause`. */
function constraintNameOf(err: unknown): string | null {
  let current: unknown = err
  for (let depth = 0; depth < 5; depth += 1) {
    if (typeof current !== "object" || current === null) return null
    const { constraint_name: name, cause } = current as {
      constraint_name?: unknown
      cause?: unknown
    }
    if (typeof name === "string" && name !== "") return name
    current = cause
  }
  return null
}
