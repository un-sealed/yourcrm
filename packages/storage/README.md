# `@unsealed-crm/storage`

File bytes in S3-compatible storage. PostgreSQL only stores what is known about a file.

```ts
const storage = new StorageService(storageConfigFromEnv(env)) // one per process
const mine = storage.forWorkspace(workspaceId)
const key = mine.createKey("offer.pdf") // <workspace id>/<random id>/offer.pdf
await mine.signUpload({ key, contentType, sizeBytes, expiresInSeconds })
await mine.signDownload({ key, fileName, contentType, disposition, expiresInSeconds })
await mine.head(key) // null when it is not there
```

## Rules

- **Nothing without a workspace.** Every read, write and link goes through `forWorkspace` and is
  refused (`StorageKeyError`) for a key outside that workspace's part of the bucket, also when the
  key comes from our own database.
- **Only the server makes keys** (`createKey`). Never accept one from a client, never send one out.
- **Size and type are part of an upload link.** The storage refuses anything else, so a link for a
  small PDF cannot be used to store a large video or a web page.
- **The file name never goes into a header as typed.** `contentDisposition` takes care of quotes,
  line breaks and other alphabets.
- **The bucket stays private.** Links are the only way in.

## Settings

| Variable                     | Default                 | Meaning                                                            |
| ---------------------------- | ----------------------- | ------------------------------------------------------------------ |
| `STORAGE_ENDPOINT`           | `http://localhost:9000` | Where our servers reach the storage                                |
| `STORAGE_PUBLIC_ENDPOINT`    | same as above           | Where browsers reach it; must be https when the app is             |
| `STORAGE_REGION`             | `us-east-1`             | Region of the bucket; `auto` for Cloudflare R2                     |
| `STORAGE_BUCKET`             | `unsealed-crm`          | Name of the bucket; it must exist                                  |
| `STORAGE_ACCESS_KEY`         | `minioadmin`            | Access key, see below for what it may do                           |
| `STORAGE_SECRET_KEY`         | `minioadmin`            | Its secret                                                         |
| `STORAGE_FORCE_PATH_STYLE`   | `true`                  | `true`: bucket in the path. `false`: bucket in the host name (AWS) |
| `STORAGE_MAX_FILE_MB`        | `25`                    | Largest single file                                                |
| `STORAGE_WORKSPACE_LIMIT_MB` | `10240`                 | All files of one workspace together; `0` = no limit                |

The access key needs `s3:GetObject`, `s3:PutObject` and `s3:DeleteObject` on the files, and
`s3:ListBucket` on the bucket. Without the last one the health check fails, and a missing file is
reported as forbidden instead of missing.

## The bucket's CORS rule

Browsers send files straight to the storage, which has to allow that for the address of the app.
Put your own `APP_URL` here:

```json
[
  {
    "AllowedOrigins": ["https://crm.example.com"],
    "AllowedMethods": ["PUT", "GET"],
    "AllowedHeaders": ["content-type"],
    "MaxAgeSeconds": 3600
  }
]
```

- **AWS S3**: bucket, Permissions, Cross-origin resource sharing (CORS).
- **Cloudflare R2**: bucket, Settings, CORS policy. Name the header as above; do not use `*`.
- **MinIO** allows every website by default. Set `MINIO_API_CORS_ALLOW_ORIGIN` to the address of the
  app; the free edition has no rule per bucket.
- **Versity S3 Gateway**: `VGW_CORS_ALLOW_ORIGIN`.

Without the rule every upload ends with "Could not reach the file storage" although the server works.

## Differences between providers

- **Checksums.** The AWS SDK adds a CRC32 by default. In an upload link that is the checksum of an
  empty file, so the upload fails; R2 and older servers refuse the header altogether. Both clients
  here use `WHEN_REQUIRED`.
- **A link only works at the address it was signed for**, because the host name is part of the
  signature. That is what `STORAGE_PUBLIC_ENDPOINT` is for: a link signed for `http://storage:9000`
  is useless in a browser.
- **Cloudflare R2** serves signed links only at `https://<account id>.r2.cloudflarestorage.com`, not at
  a custom domain. Leave `STORAGE_PUBLIC_ENDPOINT` empty.
- **AWS S3** wants the bucket in the host name for new regions: set `STORAGE_FORCE_PATH_STYLE=false`.
- **A file that is not there**: HEAD has no body, so only the status 404 tells. AWS answers 403
  when the key may not list the bucket.

## Tests

`bun test` needs no server. With one, also check what only the other side can promise:

```bash
TEST_STORAGE_URL=http://<access key>:<secret key>@127.0.0.1:9000/<bucket> bun test
```
