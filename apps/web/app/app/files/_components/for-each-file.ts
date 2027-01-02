import { toast } from "@unsealed-crm/ui"
import { ApiError } from "@/lib/api-client"

/**
 * Does the same to several files, one after the other, and does not stop at
 * one that fails. People hear how many worked, and why the others did not.
 */
export async function forEachFile(
  ids: readonly string[],
  act: (id: string) => Promise<unknown>,
  done: string,
): Promise<void> {
  let worked = 0
  let reason: string | null = null
  for (const id of ids) {
    try {
      await act(id)
      worked += 1
    } catch (error) {
      reason ??= error instanceof ApiError ? error.message : "Please try again."
    }
  }
  const count = (n: number) => (n === 1 ? "1 file" : `${n} files`)
  if (worked > 0) toast({ title: `${count(worked)} ${done}` })
  if (reason !== null) {
    toast({
      title: `${count(ids.length - worked)} not ${done}`,
      description: reason,
      tone: "error",
    })
  }
}
