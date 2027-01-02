"use client"

import Link from "next/link"
import { HOME_PATH, withNext } from "@/lib/next-path"
import { AuthFooter, AuthHeading, authLinkClass, AuthShell } from "./auth-shell"
import { SignInSteps } from "./sign-in-steps"

/** `next` has already been through `safeNextPath`. */
export function LoginForm({ next, canSignUp }: { next: string | null; canSignUp: boolean }) {
  return (
    <AuthShell>
      <SignInSteps
        intro={
          <AuthHeading title="Log in to Unsealed CRM">Welcome back to your workspace.</AuthHeading>
        }
        footer={
          canSignUp ? (
            <AuthFooter>
              No account?{" "}
              <Link href={withNext("/signup", next)} className={authLinkClass}>
                Sign up
              </Link>
            </AuthFooter>
          ) : null
        }
        // A full page load: answers fetched while signed out, or by whoever used this tab before,
        // must not survive into the new session.
        onSignedIn={() => window.location.assign(next ?? HOME_PATH)}
      />
    </AuthShell>
  )
}
