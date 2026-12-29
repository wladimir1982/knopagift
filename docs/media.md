# Product media

Photos, videos and 360° sets of products and accessories ([ADR-0011](adr/0011-images-and-video.md), [ADR-0017](adr/0017-product-options-and-configurator.md)). Code: `apps/api/src/media/`; tables: `src/db/schema/media.ts`; limits and formats: `MEDIA_LIMITS` in `packages/contracts`. Where files are kept: [media storage](media-storage.md).

## From upload to storefront

1. `POST /v1/admin/media/uploads` creates a `pending` item and returns a URL for each file, valid for 15 minutes.
2. The browser sends each file with `PUT`.
3. `POST /v1/admin/media/:id/finalize` copies each file from `incoming/<source id>` to a key no upload URL can write to and checks **the copy**: its size, and its type by the first bytes. Then the item is `processing` and its job is queued, in one transaction. Repeating the request is safe.
4. The worker generates the public files and makes the item `ready`, or `failed` with a reason (#74 images and 360° sets, #75 videos). It decodes the file anyway, so it also checks what needs decoding: the smallest photo size, the length of a video.

If the API dies between the copy and the commit, the copy stays in `masters/` or `originals/` without a row that knows it. It is private and rare, so nothing cleans it up.

An upload that is not finalized within an hour is abandoned: not listed, not counted, and its row is deleted by the purge job.

The unedited photo of an `edited` image goes the same way through `POST /v1/admin/media/:id/original` and `…/original/finalize`. It is kept forever in `media-private` and cannot be replaced.

## Rules

- Media does not change the product's `version`, so it never makes an open product form stale. A new order must name every item of the gallery, otherwise it is refused with `order_outdated`.
- Publishing a product or an accessory needs a `ready` primary image with an alt text in every locale. A published or hidden product cannot lose it. Other edits do not check it, so products published before the rule can still be changed.
- AI-generated media is never primary; the database refuses it too.
- URLs of generated files are built from the stored keys in one place, `toFiles` in `media.repository.ts`, for the admin and the storefront.

## Deleting

Deleting hides an item at once. The job `media-purge` deletes its public files 30 days later, by the keys in the database; until then it can be restored. After 30 days it cannot, even if the job has not run or failed halfway. Private files stay. Deleting a draft product deletes its media the same way, but without a way to restore it.

## For the processing jobs (#74, #75)

- Handle `mediaImageJob` and `mediaVideoJob` (`media-jobs.ts`) and call `markMediaFailed` from `onPermanentFailure`. For a new failure reason add it to `MEDIA_FAILURE_REASONS` and a text to the admin translations.
- Read `product_media_sources` (`master`, or `frame` in order; never `original`), write `product_media_files`.
- pg-boss drops jobs that nobody took for about two weeks. An item whose job was dropped stays `processing`; delete it and upload the file again.
- When an item of a published product becomes `ready`, its pages have to be refreshed; the worker cannot do that yet.
