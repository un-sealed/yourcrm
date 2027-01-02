import { describe, expect, test } from "bun:test"
import { DrizzleQueryError, is } from "drizzle-orm"
import { getTableConfig, PgTable } from "drizzle-orm/pg-core"
import * as schema from "./schema"
import { TAKEN_VALUES, takenValueOf } from "./taken-values"

/** Unique rules about our own keys. Nobody types these, so nobody can correct them. */
const OUR_OWN_KEYS = [
  "account_tokens_hash_uidx",
  // issueAccountToken() replaces the open link of the same kind first.
  "account_tokens_open_uidx",
  "ai_action_approvals_request_idx",
  "ai_agent_runs_event_idx",
  "ai_connections_active_uidx",
  "api_keys_hash_uidx",
  "app_scope_grants_unique_live_uidx",
  // createBooking() answers it with BookingSlotTakenError.
  "bookings_link_start_uidx",
  "call_transcripts_external_idx",
  "calls_provider_call_uidx",
  "campaign_recipients_campaign_person_uidx",
  "cs_playbook_tasks_task_uidx",
  "custom_field_values_definition_record_uidx",
  "email_messages_message_id_uidx",
  "event_outbox_event_uidx",
  "inbox_item_states_item_uidx",
  "integration_credentials_slot_uidx",
  "integration_webhook_events_idempotency_uidx",
  "marketing_consents_token_uidx",
  "marketing_consents_workspace_person_uidx",
  "notification_preferences_user_uidx",
  "onboarding_progress_workspace_uidx",
  "portal_sessions_token_hash_uidx",
  "search_index_record_uidx",
  "sequence_step_runs_step_uidx",
  "sequence_steps_position_uidx",
  "sessions_token_hash_key",
  "taggables_tag_object_record_uidx",
  "user_recovery_codes_uidx",
  "webhook_deliveries_idempotency_uidx",
  "whatsapp_conversations_connection_phone_uidx",
  "whatsapp_messages_provider_message_uidx",
  "workflow_run_steps_index_idx",
  "workflow_runs_event_idx",
  "workspace_invites_token_uidx",
]

function uniqueRules(): string[] {
  return Object.values(schema as Record<string, unknown>)
    .filter((value): value is PgTable => is(value, PgTable))
    .flatMap((table) => {
      const { columns, indexes, uniqueConstraints } = getTableConfig(table)
      return [
        ...indexes.filter((index) => index.config.unique).map((index) => index.config.name),
        ...uniqueConstraints.map((constraint) => constraint.getName()),
        ...columns.filter((column) => column.isUnique).map((column) => column.uniqueName),
      ]
    })
    .filter((name): name is string => name !== undefined)
}

function refusedBy(constraint_name: string, code = "23505"): Error {
  const cause = Object.assign(new Error("duplicate key"), { code, constraint_name })
  return new DrizzleQueryError("insert ...", [], cause)
}

describe("taken values", () => {
  test("every unique rule has a message, or is about a key of ours", () => {
    // A new unique index fails here until it is in one of the two lists.
    const known = [...Object.keys(TAKEN_VALUES), ...OUR_OWN_KEYS].sort()
    expect([...new Set(uniqueRules())].sort()).toEqual(known)
  })

  test("says what is taken, through the error drizzle wraps around it", () => {
    expect(takenValueOf(refusedBy("invoices_workspace_number_uidx"))).toEqual({
      field: "number",
      message: "An invoice with this number already exists.",
    })
  })

  test("leaves everything else alone", () => {
    expect(takenValueOf(refusedBy("workflow_runs_event_idx"))).toBeNull()
    expect(takenValueOf(refusedBy("constructor"))).toBeNull()
    expect(takenValueOf(refusedBy("invoices_workspace_number_uidx", "23503"))).toBeNull()
    expect(takenValueOf(new Error("boom"))).toBeNull()
  })
})
