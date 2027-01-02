import { z } from "zod"

/**
 * Auth request contracts (email + password; no OAuth, SAML or passkeys yet).
 * `apps/api/src/routes/modules/auth.ts` mounts them under `/api/v1/auth`; the
 * web app posts the same shapes. Changing a schema here is a versioned-API
 * change.
 */

export const MIN_PASSWORD_LENGTH = 8

export const emailSchema = z.string().trim().toLowerCase().email().max(320)

export const passwordSchema = z.string().min(MIN_PASSWORD_LENGTH).max(256)

export const signupSchema = z.object({
  name: z.string().trim().min(1).max(255),
  email: emailSchema,
  password: passwordSchema,
  /** Defaults to "<name>'s workspace" slugified when omitted. */
  workspaceName: z.string().trim().min(1).max(255).optional(),
})

export type SignupInput = z.infer<typeof signupSchema>

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(256),
})

export type LoginInput = z.infer<typeof loginSchema>

/** A single-use token out of a link: 32 bytes in base64url. */
const linkTokenSchema = z.string().trim().min(20).max(200)
const personNameSchema = z.string().trim().min(1).max(255)
const currentPasswordSchema = z.string().min(1).max(256)
/** Six digits from an app, or a recovery code with or without its dashes. */
const signInCodeSchema = z.string().trim().min(6).max(40)

export const signInCodeInputSchema = z.object({
  challenge: linkTokenSchema,
  code: signInCodeSchema,
})

export const forgotPasswordSchema = z.object({ email: emailSchema })

export const linkTokenInputSchema = z.object({ token: linkTokenSchema })

export const resetPasswordSchema = z.object({ token: linkTokenSchema, password: passwordSchema })

export const changePasswordSchema = z.object({
  currentPassword: currentPasswordSchema,
  newPassword: passwordSchema,
})

export const changeEmailSchema = z.object({ email: emailSchema, password: currentPasswordSchema })

export const updateAccountSchema = z.object({ name: personNameSchema })

export const passwordInputSchema = z.object({ password: currentPasswordSchema })

export const confirmTwoStepSchema = z.object({ code: signInCodeSchema })

export const passwordAndCodeSchema = z.object({
  password: currentPasswordSchema,
  code: signInCodeSchema,
})

export const createWorkspaceSchema = z.object({ name: z.string().trim().min(1).max(255) })

export const switchWorkspaceSchema = z.object({ workspaceId: z.string().uuid() })

/** `name` and `password` only for somebody who has no account yet. */
export const acceptInvitationSchema = z.object({
  token: linkTokenSchema,
  name: personNameSchema.optional(),
  password: passwordSchema.optional(),
})
