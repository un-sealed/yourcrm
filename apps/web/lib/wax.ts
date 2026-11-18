/**
 * Wax — the product name of the AI assistant. Users meet "Wax" and a robot
 * icon, never the model behind it: which model answers is installation
 * configuration that only system admins see (Admin → AI). The API already
 * withholds model and provider from everyone else, so the UI has nothing
 * to leak. The system prompt uses the same name (`AI_ASSISTANT_NAME` in
 * `@unsealed-crm/crm`); change both together.
 */
export const WAX = {
  name: "Wax",
  ask: "Ask Wax",
  intro:
    "Wax is the AI assistant built into Unsealed. It answers questions about your CRM using only the records you are allowed to see.",
} as const
