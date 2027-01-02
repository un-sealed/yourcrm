import { createHash } from "node:crypto"
import type { AccountMail, AccountMailMessage } from "@unsealed-crm/auth"
import type { WorkspaceInviteMailPort } from "@unsealed-crm/crm/src/settings"
import { emailTemplates, getMailer, type Mailer, type RenderedEmail } from "@unsealed-crm/mailer"

/**
 * The words and links of every email about an account, and the mailer behind
 * them.
 *
 * Tokens travel in the #fragment of a link. Browsers never send that part, so
 * it stays out of the logs of our servers and of every proxy in between, and a
 * mail scanner that opens the link cannot use it up.
 */

function render(message: AccountMailMessage): RenderedEmail {
  const { name } = message
  switch (message.kind) {
    case "confirm_email":
    case "confirm_new_email":
      return emailTemplates.verifyEmail({
        url: `/verify-email#${message.token}`,
        name,
        expiresInMinutes: message.expiresInMinutes,
        purpose: message.kind === "confirm_email" ? "signup" : "change",
      })
    case "password_reset":
      return emailTemplates.passwordReset({
        url: `/reset-password#${message.token}`,
        name,
        expiresInMinutes: message.expiresInMinutes,
      })
    case "password_changed":
      return emailTemplates.passwordChanged({
        resetUrl: "/forgot-password",
        name,
        changedAt: message.at,
      })
    case "email_change_requested":
      return emailTemplates.notification({
        title: "Your email address is about to change",
        body: `Somebody asked to move your Unsealed CRM account to ${message.newEmail}. If that was you, open the email we sent there. If it was not you, set a new password now. That stops the change.`,
        url: "/forgot-password",
        actionLabel: "Set a new password",
        reason: "somebody asked to change the address of your account",
        preferencesUrl: null,
      })
    case "email_changed":
      return emailTemplates.notification({
        title: "Your email address was changed",
        body: `Your Unsealed CRM account now uses ${message.newEmail}. Sign in with that address from now on. If you did not change it, tell the admin of your workspace right away.`,
        url: "/login",
        actionLabel: "Sign in",
        reason: "this was the address of your account until now",
        preferencesUrl: null,
      })
    case "two_step_on":
      return emailTemplates.notification({
        title: "Two-step sign-in is on",
        body: "From now on, signing in needs your password and a code from your authenticator app. Keep your recovery codes in a safe place. If you did not turn this on, set a new password now.",
        url: "/forgot-password",
        actionLabel: "Set a new password",
        reason: "the sign-in of your account was changed",
        preferencesUrl: null,
      })
    case "two_step_off":
      return emailTemplates.notification({
        title: "Two-step sign-in is off",
        body: "From now on, your password alone is enough to sign in. If you did not turn this off, set a new password now.",
        url: "/forgot-password",
        actionLabel: "Set a new password",
        reason: "the sign-in of your account was changed",
        preferencesUrl: null,
      })
  }
}

/** The same mail is not sent twice, and the key does not give the token away. */
function idempotencyKey(kind: string, token?: string): string {
  const id = token ? createHash("sha256").update(token).digest("hex") : crypto.randomUUID()
  return `${kind}:${id.slice(0, 36)}`
}

export function createAccountMail(mailer: () => Mailer = getMailer): AccountMail {
  return {
    get delivers() {
      return mailer().delivers
    },
    async send(message) {
      await mailer().send({
        ...render(message),
        to: message.to,
        tag: message.kind,
        idempotencyKey: idempotencyKey(
          message.kind,
          "token" in message ? message.token : undefined,
        ),
      })
    },
  }
}

const ROLE_LABELS: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  member: "Member",
  viewer: "Viewer",
}

export function createInviteMail(mailer: () => Mailer = getMailer): WorkspaceInviteMailPort {
  return {
    get delivers() {
      return mailer().delivers
    },
    async send(invite) {
      await mailer().send({
        ...emailTemplates.workspaceInvite({
          url: `/invite#${invite.token}`,
          workspaceName: invite.workspaceName,
          inviterName: invite.inviterName,
          roleLabel: ROLE_LABELS[invite.role],
          expiresInMinutes: invite.expiresInMinutes,
        }),
        to: invite.to,
        tag: "workspace_invite",
        idempotencyKey: idempotencyKey("workspace_invite", invite.token),
      })
    },
  }
}
