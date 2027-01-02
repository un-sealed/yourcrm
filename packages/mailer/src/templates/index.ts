import { loadEnv } from "@unsealed-crm/config"
import { renderEmail, type RenderedEmail } from "./layout"
import { appLink, durationText, momentText, nameValue, oneLine, textValue } from "./values"

/**
 * The words of every system email. Each says who it is from, what to do, why
 * this person got it and what to do if they did not ask for it.
 *
 * `url` fields take a path (`/reset-password#token=...`) or a full address on
 * APP_URL; any other address throws. Put a token in the `#fragment`, which
 * browsers never send to a server, so that it stays out of logs.
 */
export type EmailTemplates = {
  verifyEmail(input: {
    url: string
    name?: string | null
    expiresInMinutes: number
    /** `change`: an existing account moves to this address. Default `signup`. */
    purpose?: "signup" | "change"
  }): RenderedEmail
  passwordReset(input: {
    url: string
    name?: string | null
    expiresInMinutes: number
  }): RenderedEmail
  passwordChanged(input: {
    /** Where to ask for a new password if it was somebody else. */
    resetUrl: string
    name?: string | null
    changedAt: Date
  }): RenderedEmail
  workspaceInvite(input: {
    url: string
    workspaceName: string
    inviterName?: string | null
    /** As people read it, such as `Member`. */
    roleLabel?: string | null
    expiresInMinutes: number
  }): RenderedEmail
  /** To a customer of the workspace, who may never have heard of Unsealed CRM. */
  portalMagicLink(input: {
    url: string
    workspaceName: string
    name?: string | null
    expiresInMinutes: number
  }): RenderedEmail
  notification(input: {
    /** Subject and heading. */
    title: string
    body?: string | null
    url: string
    actionLabel?: string
    /** Completes "You got this email because ...", such as `a task was assigned to you`. */
    reason: string
    /** Default: the notification settings page. `null` for notices nobody can switch off. */
    preferencesUrl?: string | null
  }): RenderedEmail
  welcome(input: {
    url?: string
    name?: string | null
    workspaceName?: string | null
  }): RenderedEmail
}

/** Templates for one public address. `appUrl` is read when an email is made, not before. */
export function createEmailTemplates(appUrl: () => string): EmailTemplates {
  const link = (value: string) => appLink(value, appUrl())

  return {
    verifyEmail(input) {
      const change = input.purpose === "change"
      const heading = change ? "Confirm your new email address" : "Confirm your email address"
      return renderEmail({
        subject: heading,
        preview: "One click and you are done.",
        heading,
        paragraphs: [
          greeting(input.name),
          change
            ? "You asked to use this address for your Unsealed CRM account. Confirm it to finish the change."
            : "Please confirm that this address is yours, so that we can reach you if you ever lose your password.",
        ],
        action: { label: "Confirm email address", url: link(input.url), printUrl: true },
        note: linkLife(input.expiresInMinutes),
        footer: [
          change
            ? "You got this email because someone asked to use this address for an Unsealed CRM account. If it was not you, ignore this email and nothing changes."
            : "You got this email because an Unsealed CRM account was created with this address. If it was not you, ignore this email.",
        ],
      })
    },

    passwordReset(input) {
      return renderEmail({
        subject: "Reset your password",
        preview: "Choose a new password for your Unsealed CRM account.",
        heading: "Reset your password",
        paragraphs: [
          greeting(input.name),
          "We were asked to reset the password of your Unsealed CRM account. Choose a new one here:",
        ],
        action: { label: "Choose a new password", url: link(input.url), printUrl: true },
        note: linkLife(input.expiresInMinutes),
        footer: [
          "You got this email because someone asked to reset the password for this address. If it was not you, ignore this email. Your password stays the same.",
        ],
      })
    },

    passwordChanged(input) {
      return renderEmail({
        subject: "Your password was changed",
        preview: "If this was not you, reset your password now.",
        heading: "Your password was changed",
        paragraphs: [
          greeting(input.name),
          `The password of your Unsealed CRM account was changed on ${momentText(input.changedAt)}.`,
          "If that was you, there is nothing to do. If it was not you, reset your password now and tell your workspace admin.",
        ],
        action: { label: "Reset my password", url: link(input.resetUrl) },
        footer: [
          "You got this email because the password of your account changed. We always tell you, so that nobody can change it without you knowing.",
        ],
      })
    },

    workspaceInvite(input) {
      const workspace = nameValue(input.workspaceName, 60)
      const inviter = input.inviterName ? nameValue(input.inviterName, 60) : ""
      const role = input.roleLabel ? nameValue(input.roleLabel, 40) : ""
      return renderEmail({
        subject: `Join ${oneLine(input.workspaceName, 60)} on Unsealed CRM`,
        preview: "You have been invited to a workspace.",
        heading: `Join ${workspace} on Unsealed CRM`,
        paragraphs: [
          "Hello,",
          inviter
            ? `${inviter} invited you to work together in the workspace ${workspace}.`
            : `You are invited to the workspace ${workspace}.`,
          ...(role ? [`Your role will be ${role}.`] : []),
        ],
        action: { label: "Accept invitation", url: link(input.url), printUrl: true },
        note: linkLife(input.expiresInMinutes),
        footer: [
          `You got this email because someone in ${workspace} entered this address. If you do not know them, ignore this email and you will not be added.`,
        ],
      })
    },

    portalMagicLink(input) {
      const workspace = nameValue(input.workspaceName, 60)
      return renderEmail({
        subject: `Your sign-in link for ${oneLine(input.workspaceName, 60)}`,
        preview: "Use this link to sign in. No password needed.",
        from: workspace,
        heading: `Sign in to ${workspace}`,
        paragraphs: [
          greeting(input.name),
          `Here is your link to the customer portal of ${workspace}. You do not need a password.`,
        ],
        action: { label: "Sign in", url: link(input.url), printUrl: true },
        note: linkLife(input.expiresInMinutes),
        footer: [
          `You got this email because someone asked to sign in to the customer portal of ${workspace} with this address. If it was not you, ignore this email. Nobody can sign in without the link.`,
        ],
      })
    },

    notification(input) {
      const title = nameValue(input.title, 160)
      const paragraphs = textValue(input.body ?? "")
      return renderEmail({
        subject: oneLine(input.title, 160),
        preview: paragraphs[0]?.replace(/\n/g, " ") ?? title,
        heading: title,
        paragraphs,
        action: { label: input.actionLabel ?? "Open in Unsealed CRM", url: link(input.url) },
        footer: [`You got this email because ${nameValue(input.reason, 200)}.`],
        ...(input.preferencesUrl === null
          ? {}
          : {
              footerLink: {
                label: "Choose which emails you get",
                url: link(input.preferencesUrl ?? "/app/settings/notifications"),
              },
            }),
      })
    },

    welcome(input) {
      const workspace = input.workspaceName ? nameValue(input.workspaceName, 60) : ""
      return renderEmail({
        subject: "Welcome to Unsealed CRM",
        preview: "Your account is ready. Here is a good way to start.",
        heading: "Welcome to Unsealed CRM",
        paragraphs: [
          greeting(input.name),
          workspace
            ? `Your account is ready, and so is your workspace ${workspace}.`
            : "Your account is ready.",
          "A good way to start: add the people you work with, put your open deals on the board, and invite your team.",
        ],
        action: { label: "Open Unsealed CRM", url: link(input.url ?? "/app") },
        footer: [
          "You got this email because an Unsealed CRM account was created with this address. If it was not you, someone may have mistyped their own address, and you can ignore this email.",
        ],
      })
    },
  }
}

/** The templates of this deployment, with links to APP_URL. */
export const emailTemplates: EmailTemplates = createEmailTemplates(() => loadEnv().APP_URL)

function greeting(name: string | null | undefined): string {
  const safe = name ? nameValue(name, 60) : ""
  return safe ? `Hi ${safe},` : "Hello,"
}

function linkLife(minutes: number): string {
  return `The link works once and expires in ${durationText(minutes)}.`
}
