# Roles and permissions

How access is split between **system admins** and the four workspace roles
(GitHub issue #6). The server is always the boundary: every domain service
method calls `requirePermission()` (or `requireSystemAdmin()`), and the web UI
hides or disables what the API would reject. It does not replace those checks.

## The two role systems

|                    | Where it lives                       | Who has it                                                                                  | What it governs                                                                                                                                         |
| ------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **System admin**   | `users.system_role = 'system_admin'` | People who run the installation. Granted from the CLI: `bun run system-admin:grant <email>` | Installation-wide settings: the AI provider, model and keys (`/admin`). Independent of workspaces. Being a system admin grants **no** workspace rights. |
| **Workspace role** | `memberships.role`                   | Each person, per workspace                                                                  | Everything inside one workspace's CRM                                                                                                                   |

Workspace roles, ranked in `packages/permissions/src/policy.ts`:

| Action                                                           | Viewer | Member | Admin | Owner |
| ---------------------------------------------------------------- | :----: | :----: | :---: | :---: |
| `read`                                                           |   ✓    |   ✓    |   ✓   |   ✓   |
| `create`, `update`, `export`, `share`, `send_external`, `run_ai` |        |   ✓    |   ✓   |   ✓   |
| `delete`, `run_automation`, `admin` (configuration)              |        |        |   ✓   |   ✓   |

Owner vs. admin: an owner can do everything an admin can. In addition, only an
owner can change or deactivate another owner, and nobody can remove the last
owner. Nobody can raise their own role or grant a role above their own
(`packages/crm/src/settings/roles.ts`).

Record visibility sits on top of the role rank. When the workspace setting
`recordVisibility` is `own`, members and viewers see only records they own,
while admins and owners always see everything (`packages/permissions/src/records.ts`).
Some modules apply the same owner-scoping themselves: the inbox, reports,
customer success and AI conversations. AI conversations are private to the
person who started them, even from admins.

## Installation level (system admin only)

| Feature                                                                            | System admin | Owner / Admin / Member / Viewer | Enforced                                                                                              |
| ---------------------------------------------------------------------------------- | :----------: | :-----------------------------: | ----------------------------------------------------------------------------------------------------- |
| Admin console `/admin`, AI provider connections and keys                           |      ✓       |                –                | `requireSystemAdmin` in `crm/ai-connections`; `/admin` layout gate; user-menu link                    |
| See which AI model/provider powers Wax, AI agents, call insights and AI governance |      ✓       |     – (returned as `null`)      | `canSeeAiModel` in `ai-assistant`, `ai-agents`, `conversation-intelligence`, `ai-governance` services |
| Choose the model for an AI agent or a call analysis                                |      ✓       |             – (403)             | `requireSystemAdmin` in `ai-agents` create/update and `conversation-intelligence` analyse             |

## Workspace level

Key: **R** = read · **W** = create/update · **D** = delete · **C** = configure ·
– = no access. "UI" lists what the web app hides or disables for a role.

### Workspace administration (owner/admin only)

| Feature                                                | Viewer | Member        | Admin          | Owner | Server                                                                         | UI                                                 |
| ------------------------------------------------------ | ------ | ------------- | -------------- | ----- | ------------------------------------------------------------------------------ | -------------------------------------------------- |
| Workspace profile (name, timezone, currency, branding) | R      | R             | R W            | R W   | `settings/service` (read for everyone, update needs `admin`)                   | `/app/settings` page gated to admin                |
| Members, invites, role changes, deactivation           | –      | –             | ✓ (not owners) | ✓     | `settings/service` + `roles.ts`                                                | Settings page gated; role menu trimmed             |
| Teams                                                  | –      | –             | ✓              | ✓     | `settings/teams-service` (`admin`)                                             | Settings page gated                                |
| Audit log (read-only for everyone)                     | –      | –             | R              | R     | `settings/compliance-service` (`admin`)                                        | Settings page gated                                |
| GDPR/DPDP data requests                                | –      | –             | ✓              | ✓     | `settings/compliance-service` (`admin`)                                        | Settings page gated                                |
| Integrations (connect, rotate, disconnect)             | –      | –             | ✓              | ✓     | `integrations/service` (`admin` on every method)                               | Page gated, hidden from nav                        |
| API keys and webhooks                                  | –      | –             | ✓              | ✓     | `api-webhooks/service` (`admin`). A key's role is capped at its creator's role | Page gated, hidden from nav                        |
| Import / Export jobs                                   | –      | –             | ✓              | ✓     | `import-export/service` (`admin` on every method) **(changed)**                | Pages gated, hidden from nav                       |
| Marketplace install, uninstall, register               | R      | R             | ✓              | ✓     | `marketplace/service` (`admin`)                                                | Hidden from nav; install buttons gated             |
| Onboarding checklist: dismiss and sample data          | R      | R             | ✓              | ✓     | `onboarding/service` (`admin`)                                                 | Action buttons admin-only; hidden from nav         |
| Pipelines and stages                                   | R      | R             | R C            | R C   | `pipelines/service` (`admin` for every change) **(changed)**                   | Create, edit, stage and delete controls admin-only |
| Custom object and field schema                         | R      | R             | R C            | R C   | `custom-objects/service` (`admin`)                                             | Schema controls admin-only                         |
| AI governance policies                                 | R      | R             | C              | C     | `ai-governance/service` (`admin`)                                              | Policy controls admin-only                         |
| Turn workflow automations on, or run them now          | R      | R (can draft) | ✓              | ✓     | `automation/service` (`run_automation`, which needs admin rank)                | Enable/run controls admin-only                     |

### Day-to-day CRM work

Every module below follows the foundation ranks: viewers read, members create,
edit and send, and admins and owners also delete. The UI hides **New** actions
for viewers, **Delete** for members and viewers, and edit/send controls for
viewers.

| Module                                                              | Viewer          | Member                                           | Admin / Owner                    | Notes                                                                                       |
| ------------------------------------------------------------------- | --------------- | ------------------------------------------------ | -------------------------------- | ------------------------------------------------------------------------------------------- |
| People, companies, leads, deals, tasks, activities, calendar, files | R               | R W                                              | R W D                            | Owner-scoped when `recordVisibility = own`                                                  |
| Products, quotes, invoices (incl. payments)                         | R               | R W                                              | R W D                            |                                                                                             |
| Email, WhatsApp, calling                                            | R               | R W + send                                       | R W D + send                     | Send and place-call need `send_external`                                                    |
| Unified inbox                                                       | R (own)         | R W (own)                                        | R W (all)                        | Admins see the whole team inbox                                                             |
| Sequences                                                           | R               | R W + enroll                                     | R W D, assign owner              | Assigning a sequence to someone else needs `admin`                                          |
| Marketing campaigns and segments                                    | R               | R W + send                                       | R W D + send                     |                                                                                             |
| Booking links, forms, knowledge base                                | R               | R W (publish = `update`)                         | R W D                            |                                                                                             |
| Tickets, customer success                                           | R               | R W                                              | R W D                            | Customer success is owner-scoped for members                                                |
| Reports, dashboards                                                 | R               | R W (own)                                        | R W D (all)                      | Reports: members edit their own                                                             |
| Custom object records                                               | R               | R W                                              | R W D                            |                                                                                             |
| AI assistant (Wax)                                                  | ask (own chats) | ask (own chats)                                  | ask (own chats)                  | Read-only tools, run with the asker's permissions                                           |
| AI agents                                                           | R               | R W, enable, run                                 | R W D, enable, run, assign owner | Agent writes go through the AI approval queue                                               |
| AI approval queue                                                   | R               | approve requests they could carry out themselves | same as member                   | Approving needs `run_ai` plus the target action, and you can never approve your own request |
| Call insights (conversation intelligence)                           | R               | R + analyse                                      | R + analyse                      |                                                                                             |
| Notifications and notification preferences                          | own             | own                                              | own                              | Personal                                                                                    |

## What changed for issue #6

**Server**

| Gap                                                                                                                                                             | Fix                                                                                                                                                                                                               |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Members could create, rename, restore and re-stage pipelines, which are workspace configuration (spec 10 §8)                                                    | `packages/crm/src/pipelines/service.ts`: every change requires `admin`. `ensureDefault` is a read unless it has to create the pipeline                                                                            |
| Members could create imports and exports, and viewers could list every job (spec 30 §8: "import/export admin rights")                                           | `packages/crm/src/import-export/service.ts`: every method requires `admin`                                                                                                                                        |
| Members and viewers got a 403 reading the workspace profile. The sidebar reads it for everyone, so they saw "Unsealed CRM" instead of the workspace name        | `packages/crm/src/settings/service.ts` `getWorkspace` requires `read`; `updateWorkspace` still requires `admin`                                                                                                   |
| The AI model/provider was hidden only in the UI for agents and call insights. The API returned it to every member, and any member could choose an agent's model | `ai-agents`, `conversation-intelligence` and `ai-governance` services now null `model`/`providerId` for non-system-admins (reusing `canSeeAiModel`/`withoutModel`). Setting a model requires `requireSystemAdmin` |

**Web**

- `apps/web/lib/workspace-access.ts` is the single helper the web uses. `roleCan()` asks the **same** `checkPermission()` the server runs, so the two cannot drift apart.
- `useWorkspaceAccess()` in `lib/use-me.ts` exposes `role`, `can(action)` and `reason(action)` from the cached `/auth/me` response.
- `components/access-gate.tsx` provides `RequireWorkspaceAccess`, a page-level "you don't have access" state.
- Navigation entries carry `requires`. The sidebar, mobile menu and ⌘K palette hide configuration pages from members and viewers (`navForRole`). The user menu and workspace switcher hide workspace settings and the setup checklist too. The user menu now shows your workspace role and whether you are a system admin.
- Module pages hide **New** for viewers and **Delete** for members, and gate edit and send controls on the action the matching service checks.

## Left as-is on purpose

- **Members can't delete their own records.** `delete` has always needed admin rank in the foundation policy. Changing that would affect every module.
- **Members can draft automations but can't switch them on.** This already matches spec 25 ("automation admin").
- **Members can create and enable AI agents.** Every agent runs with its owner's live permissions, and any write it proposes goes through the approval queue (`ai-agents/access.ts`).
- **The setup checklist stays readable to members.** It still appears on the dashboard, but only admins can act on it.

## Open questions for the product owner

1. **AI agents.** Spec 36 says "agent admin". Should enabling an AI agent require admin, the way enabling an automation does, rather than member?
2. **Product catalog.** Spec 18 says "catalog admin". Should product create and edit be admin-only?
3. **Forms, WhatsApp templates and knowledge-base publishing.** Members can currently do all three. Should publishing be admin-only (specs 16, 22, 23)?
4. **Exports for members.** Should members be able to export the records _they can see_, with owner scoping applied, rather than export being admin-only?
5. **Custom roles.** Spec 41 lists custom roles, field-level permissions and per-object permissions. Only the four fixed roles exist today.
6. **Managing system admins.** System admins are granted only from the CLI. Should `/admin` get a page for managing system admins and installation users?
7. **Workspace deletion, ownership transfer and billing.** None of these exist yet. When they do, they should be owner-only.
8. **Notification preferences back link.** The back link on `/app/settings/notifications` points to `/app/settings`, which members can't open. That page was out of scope for this change.
