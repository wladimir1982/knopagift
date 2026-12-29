# Media storage

How product photos and videos are stored ([ADR-0011](adr/0011-images-and-video.md)). Code in `apps/api` uses only the `MediaStorage` port (`src/media-storage/media-storage.ts`, injected as `MEDIA_STORAGE`), never a provider directly. `MEDIA_STORAGE` selects the adapter; every variable is described in [`apps/api/.env.example`](../apps/api/.env.example).

| Adapter | Used in                   | Files are in                             |
| ------- | ------------------------- | ---------------------------------------- |
| `local` | development, tests and CI | `apps/api/.media/` (`MEDIA_LOCAL_DIR`)   |
| `s3`    | production, on R2         | two buckets, `media` and `media-private` |

The API does not start in production with `MEDIA_STORAGE=local` or without `MEDIA_STORAGE`.

## Buckets and keys

- **`media`** is public: generated images and videos only.
- **`media-private`** is never public: incoming uploads (`incoming/<id>`), masters and originals.
- Keys are segments of `a-z 0-9 . _ -` separated by `/`, each starting and ending with a letter or digit, 200 characters at most. The rules are the same for both adapters, so a key that works locally works on R2.

## Uploading

1. The API issues a URL with `presignPut()` for the declared content type and exact size.
2. The browser sends the file with `PUT` and the returned `Content-Type` header. It adds `Content-Length` itself.
3. **The API checks the file before using it**, on a copy the upload URL cannot reach: the size with `head()`, the type by content with `readStart()`. Size and type are signed, but R2 does not document that it enforces a signed `Content-Length`, so the signature alone proves nothing. The finalize endpoint does this ([product media](media.md)).

A presigned `PUT` cannot say "at most N bytes", so the limits of ADR-0011 are checked before a URL is issued.

## Local adapter

With `MEDIA_STORAGE=local` the API has two more routes, which stand in for R2. They are not in the OpenAPI document, and they are not registered with `MEDIA_STORAGE=s3`, so they never exist in production.

| Route                                      | Stands in for                                                                                                              |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `PUT /v1/dev/media/uploads/<bucket>/<key>` | The presigned URL. The signature in the query is the authorisation: no session or cookie. Another type or size gets `403`. |
| `GET /v1/dev/media/public/<key>`           | `media.knopagift.com`. Serves the `media` bucket only, with range requests for video.                                      |

- CORS allows the admin origins (`ADMIN_ORIGIN`), like the rule for the R2 bucket below.
- URLs are signed with `MEDIA_LOCAL_SECRET`. When it is not set, the API generates one at start-up, so URLs issued before a restart stop working.
- An upload declared as `application/json` does not work locally, because the API parses JSON bodies first. No media type is affected.
- `apps/api/.media/` is data, not a cache: git ignores it and `pnpm clean` keeps it. To start over, stop the API and delete the folder.

## R2 settings

Nothing here is created yet: it is done with the hosting (ADR-0008).

- **Buckets:** `media` and `media-private`. Other names can be set with `MEDIA_S3_PUBLIC_BUCKET` and `MEDIA_S3_PRIVATE_BUCKET`.
- **Public access:** connect the custom domain `media.knopagift.com` to `media` only, and keep the `r2.dev` address of both buckets disabled. Set `MEDIA_PUBLIC_URL=https://media.knopagift.com`.
- **Lifecycle rule** on `media-private`: delete objects with the prefix `incoming/` after 1 day.
- **API token:** Object Read & Write, limited to these two buckets. Its S3 credentials are `MEDIA_S3_ACCESS_KEY_ID` and `MEDIA_S3_SECRET_ACCESS_KEY`; `MEDIA_S3_ENDPOINT` is `https://<account id>.r2.cloudflarestorage.com`.
- **CORS** on `media-private`, so that the admin can upload from the browser:

```json
[
  {
    "AllowedOrigins": ["https://admin.knopagift.com"],
    "AllowedMethods": ["PUT"],
    "AllowedHeaders": ["content-type"],
    "MaxAgeSeconds": 3600
  }
]
```

### To verify on the real bucket

The S3 adapter is tested against a fake HTTP handler only. Once the buckets exist, check:

- [ ] A browser upload to a presigned URL succeeds. The AWS SDK adds a checksum of the empty body to presigned URLs by default, which has broken uploads to S3-compatible stores; the adapter turns this off with `requestChecksumCalculation: "WHEN_REQUIRED"`. Repeat this check after larger SDK updates.
- [ ] What happens when the `Content-Type` or the size differs from the declared one. Whatever R2 does, the `head()` check stays.
- [ ] `put` from a stream, `get`, `readStart`, `head`, `copy` between the buckets and `delete` work with the token.
- [ ] Both bucket names are right: `get()` of a missing key reports a missing object, not a missing bucket (`head()` cannot tell them apart).
- [ ] Files in `media-private` cannot be opened without a signature.
