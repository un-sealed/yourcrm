/** Auth error codes. Login failures stay generic (see service.loginUser). */
export const AUTH_ERROR_CODES = [
  "INVALID_CREDENTIALS",
  "EMAIL_TAKEN",
  "RATE_LIMITED",
  "WEAK_PASSWORD",
  "NO_WORKSPACE",
  // Typed again by somebody who is signed in. Never a 401: that means "signed out".
  "WRONG_PASSWORD",
  "WRONG_CODE",
  // The step between password and code took too long, or too many tries.
  "SIGN_IN_AGAIN",
  // Links from an email.
  "LINK_UNKNOWN",
  "LINK_EXPIRED",
  "LINK_USED",
  "LINK_REPLACED",
  // Invitations.
  "INVITE_REVOKED",
  "INVITE_NEEDS_SIGN_IN",
  "INVITE_WRONG_ACCOUNT",
  // Address and mail.
  "EMAIL_NOT_VERIFIED",
  "EMAIL_ALREADY_VERIFIED",
  "SAME_EMAIL",
  "SAME_PASSWORD",
  "MAIL_NOT_CONFIGURED",
  "MAIL_SEND_FAILED",
  // Two-step sign-in, sessions, workspaces.
  "TWO_STEP_ALREADY_ON",
  "TWO_STEP_OFF",
  // Our fault: the secret can't be read. `cause` says why, for the log.
  "TWO_STEP_UNAVAILABLE",
  "SESSION_NOT_FOUND",
  "NOT_A_MEMBER",
  "VALIDATION_ERROR",
] as const

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number]

export type AuthErrorStatus = 400 | 401 | 403 | 404 | 409 | 410 | 429 | 500 | 502 | 503

export class AuthError extends Error {
  readonly code: AuthErrorCode
  readonly status: AuthErrorStatus
  constructor(
    code: AuthErrorCode,
    message: string,
    status: AuthErrorStatus = 400,
    options?: ErrorOptions,
  ) {
    super(message, options)
    this.name = "AuthError"
    this.code = code
    this.status = status
  }
}
