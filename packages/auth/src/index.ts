export {
  devSession,
  isSystemAdmin,
  isWorkspaceRole,
  requireWorkspace,
  roleInWorkspace,
  UnauthorizedError,
  WORKSPACE_ROLES,
} from "./session"
export type {
  Session,
  SessionMembership,
  SessionOrigin,
  SessionUser,
  SystemRole,
  WorkspaceRole,
} from "./session"
export { AuthError, AUTH_ERROR_CODES, type AuthErrorCode, type AuthErrorStatus } from "./errors"
export { hashPassword, verifyPassword } from "./password"
export {
  generateSessionToken,
  hashAccountToken,
  hashSessionToken,
  SESSION_TOKEN_BYTES,
  tokenHashesEqual,
  type AccountTokenPurpose,
} from "./tokens"
export {
  ACCOUNT_RATE_LIMITS,
  createAccountRateLimiters,
  createLoginRateLimiters,
  decideRateLimit,
  LOGIN_RATE_LIMITS,
  MemoryRateLimiter,
  RateLimitedError,
  type AccountRateLimiters,
  type LoginRateLimiters,
  type RateLimitDecision,
  type RateLimiter,
  type RateLimitRule,
} from "./rate-limit"
export {
  acceptInvitationSchema,
  changeEmailSchema,
  changePasswordSchema,
  confirmTwoStepSchema,
  createWorkspaceSchema,
  emailSchema,
  forgotPasswordSchema,
  linkTokenInputSchema,
  loginSchema,
  MIN_PASSWORD_LENGTH,
  passwordAndCodeSchema,
  passwordInputSchema,
  passwordSchema,
  resetPasswordSchema,
  signInCodeInputSchema,
  signupSchema,
  switchWorkspaceSchema,
  updateAccountSchema,
  type LoginInput,
  type SignupInput,
} from "./schemas"
export type {
  AccountTokenRecord,
  AuthMembershipRecord,
  AuthSessionRecord,
  AuthStore,
  AuthUserRecord,
  InvitationRecord,
  TwoStepRecord,
  WorkspaceOfUser,
} from "./store"
export {
  GENERIC_LOGIN_FAILURE,
  loginUser,
  logoutUser,
  resolveSession,
  SESSION_IDLE_MS,
  SESSION_TTL_MS,
  signupUser,
  slugifyWorkspace,
  type AuthResult,
  type LoginResult,
  type RequestMeta,
} from "./service"
export {
  createAccountService,
  type AccountMail,
  type AccountMailMessage,
  type AccountService,
  type AccountServiceDeps,
  type AccountView,
  type InvitationView,
  type SessionView,
  type JoinedMember,
} from "./account-service"
export { createSecretBox, type SecretBox } from "./secret-box"
export { describeDevice } from "./device"
export { totpCode, totpStepAt } from "./totp"
export {
  buildSessionCookie,
  clearSessionCookie,
  parseSessionCookie,
  SESSION_COOKIE_NAME,
  type SessionCookieOptions,
} from "./cookies"
export { createMemoryAuthStore, type MemoryAuthStore, type MemoryInvitation } from "./memory-store"
