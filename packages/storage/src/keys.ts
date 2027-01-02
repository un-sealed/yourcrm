/**
 * Where a file lives in the bucket: `<workspace id>/<random id>/<readable name>`.
 *
 * The server alone makes these up. The first part says whose file it is, and
 * every read, write and link checks it (`WorkspaceStorage`), so a key that
 * got into the database in some other way still opens nobody else's file. The
 * random part keeps two files of the same name apart and keys unguessable.
 * The name is only there for people who look into the bucket.
 */
export function createStorageKey(workspaceId: string, fileName: string): string {
  const key = `${workspaceId}/${crypto.randomUUID()}/${keySafeName(fileName)}`
  if (!isWorkspaceKey(workspaceId, key)) throw new Error("storage: unusable workspace id")
  return key
}

/**
 * Whether a key lies inside the workspace's own part of the bucket. Strict on
 * purpose: a part like `..` would be resolved by browsers and proxies on the
 * way and could lead out of it again.
 */
export function isWorkspaceKey(workspaceId: string, key: string): boolean {
  if (!/^[A-Za-z0-9_-]+$/.test(workspaceId) || !key.startsWith(`${workspaceId}/`)) return false
  return key
    .slice(workspaceId.length + 1)
    .split("/")
    .every((part) => /^[A-Za-z0-9._-]+$/.test(part) && !/^\.+$/.test(part))
}

export class StorageKeyError extends Error {
  readonly code = "STORAGE_KEY_REFUSED"
  constructor() {
    // Without the key: this message may end up in a log or an answer.
    super("storage: this key does not belong to the workspace")
    this.name = "StorageKeyError"
  }
}

const MAX_BASE = 80
const MAX_EXTENSION = 16

/** Letters, digits, `-`, `_` and one dot before the extension. Never empty. */
export function keySafeName(fileName: string): string {
  const plain = fileName.normalize("NFKD").replace(/\p{M}+/gu, "")
  const dot = plain.lastIndexOf(".")
  const clean = (part: string, max: number) =>
    part
      .replace(/[^A-Za-z0-9_-]+/g, "_")
      .slice(0, max)
      .replace(/^[_-]+|[_-]+$/g, "")
  const base = clean(dot > 0 ? plain.slice(0, dot) : plain, MAX_BASE) || "file"
  const extension = dot > 0 ? clean(plain.slice(dot + 1), MAX_EXTENSION) : ""
  return extension === "" ? base : `${base}.${extension}`
}
