"use client"

import { useState, type FormEvent } from "react"
import { Button, Field, TextField } from "@unsealed-crm/ui"
import { problemText } from "@/lib/problem-text"
import { createWorkspace } from "@/lib/workspaces"

/** Creates a workspace with the signed-in person as its owner, and opens it. */
export function CreateWorkspaceForm() {
  const [name, setName] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  async function onSubmit(e: FormEvent): Promise<void> {
    e.preventDefault()
    setError(null)
    setPending(true)
    try {
      // The button stays busy until the new workspace opens.
      await createWorkspace(name.trim())
    } catch (failure) {
      setError(problemText(failure))
      setPending(false)
    }
  }

  return (
    <form className="flex flex-col gap-4" onSubmit={onSubmit}>
      <Field label="Workspace name" htmlFor="new-workspace-name" error={error}>
        <TextField
          id="new-workspace-name"
          placeholder="Acme Inc."
          required
          maxLength={255}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <Button type="submit" disabled={pending || name.trim() === ""}>
        {pending ? "Creating…" : "Create workspace"}
      </Button>
    </form>
  )
}
