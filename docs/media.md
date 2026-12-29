# Product media

Photos, videos and 360° sets of products and accessories ([ADR-0011](adr/0011-images-and-video.md), [ADR-0017](adr/0017-product-options-and-configurator.md)). Code: `apps/api/src/media/`; tables: `src/db/schema/media.ts`; limits and formats: `MEDIA_LIMITS` in `packages/contracts`. Where files are kept: [media storage](media-storage.md).

## From upload to storefront

1. `POST /v1/admin/media/uploads` creates a `pending` item and returns a URL for each file, valid for 15 minutes.
2. The browser sends each file with `PUT`.
3. `POST /v1/admin/media/:id/finalize` copies each file from `incoming/<source id>` to a key no upload URL can write to and checks **the copy**: its size, and its type by the first bytes. Then the item is `processing` and its job is queued, in one transaction. Repeating the request is safe.
4. The worker generates the public files and makes the item `ready`, or `failed` with a reason. It decodes the file anyway, so it also checks what needs decoding: the smallest photo size, the length of a video.

If the API dies between the copy and the commit, the copy stays in `masters/` or `originals/` without a row that knows it. It is private and rare, so nothing cleans it up.

An upload that is not finalized within an hour is abandoned: not listed, not counted, and its row is deleted by the purge job.

The unedited photo of an `edited` image goes the same way through `POST /v1/admin/media/:id/original` and `…/original/finalize`. It is kept forever in `media-private` and cannot be replaced.

## Rules

- Media does not change the product's `version`, so it never makes an open product form stale. A new order must name every item of the gallery, otherwise it is refused with `order_outdated`.
- Publishing a product or an accessory needs a `ready` primary image with an alt text in every locale. A published or hidden product cannot lose it. Other edits do not check it, so products published before the rule can still be changed.
- AI-generated media is never primary; the database refuses it too.
- URLs of generated files are built from the stored keys in one place, `toFiles` in `media.repository.ts`, for the admin and the storefront.

## How photos are processed

`media-image.ts` runs the job, `image-pipeline.ts` makes the files with [sharp](https://sharp.pixelplumbing.com/). A source is decoded once, to upright sRGB pixels, and every file is made from them; pixels carry no metadata, so none can get through.

| Item                | Public files                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| Photo               | `IMAGE_WIDTHS` in AVIF and WebP, never wider than the source                                           |
| Photo, not AI       | also the link preview: a 1200 × 630 JPEG with the whole photo on `OG_BACKGROUND`                       |
| Frame of a 360° set | `SPIN_FRAME_WIDTHS` in AVIF and WebP; all frames are scaled and cropped to the size that fits them all |

- Keys are `p/<media id>/<content hash>-960.avif`. The hash also covers the encoding settings, so changing them gives new URLs. It does not process existing media again.
- The rows in `product_media_files` are written before the files, so whatever an interrupted attempt leaves can be deleted. The API returns files of `ready` media only.
- `image_too_small`, `image_too_many_pixels` and `image_unreadable` fail at once. Everything else (storage, database, timeouts) is retried.
- Processor use is about `WORKER_CONCURRENCY` × `WORKER_IMAGE_THREADS` cores. On a slow server lower `WORKER_AVIF_EFFORT` (0 to 9, 2 by default): processing gets faster and AVIF files larger, for new photos only. Measured peak of a process working on one photo: about 350 MB for 4096 px, 540 MB for 50 megapixels. Each further job at the same time adds to it.

## How videos are processed

`media-video.ts` runs the job, `video-pipeline.ts` makes the files. One video is processed at a time across all workers; its status is `processing` until it is `ready` or `failed`, there is no percentage.

| File   | What it is                                                                                                                    |
| ------ | ----------------------------------------------------------------------------------------------------------------------------- |
| Video  | MP4 with the index in front (`+faststart`): H.264 High, yuv420p, CRF 23, at most 6 Mbit/s and 30 frames a second              |
| Sound  | AAC, 128 kbit/s, stereo; only when the source has sound                                                                       |
| Poster | `IMAGE_WIDTHS` in AVIF and WebP, from the frame at about 1 s, or from the middle of a video shorter than 2 s. No minimum size |

- At most 1080 pixels on the **short** side, so a vertical phone video stays 1080 × 1920. Nothing is enlarged. `width` and `height` of the item are those of the upright source, like for photos; the MP4's own are in `files`.
- HDR (HDR10, HDR10+ and HLG) is converted to SDR, otherwise it looks washed out in many browsers. Other video is not tone-mapped.
- Only the first sound track is used. When ffmpeg cannot decode it, the video is refused as `video_unreadable`.
- Tags (GPS too), chapters, subtitles and data tracks are left out.
- The keys contain a hash of the finished files, not of the source: another version of ffmpeg makes different files.
- `video_too_long` (over 60.5 s), `video_too_large`, `video_no_stream` and `video_unreadable` (damaged, incomplete, unknown codec) fail at once. Everything else (storage, a full disk, no ffmpeg) is retried.
- The job works in the system's temporary folder (`TMPDIR`) and needs about 300 MB there. It deletes its files, except when the process is killed.
- On a slow server choose a faster `WORKER_VIDEO_PRESET`. Measured on a developer's PC with the defaults: 5 s of 4K at 60 frames a second took 9 s.

### ffmpeg

The worker runs `ffmpeg` and `ffprobe` as separate programs; the repository and the API do not contain them. **The machine or image of the worker must have both, with the encoder `libx264` and the filters `zscale` (libzimg) and `tonemap`.** A starting worker checks this and logs an error that names what is missing; photos are processed all the same. The worker image comes with the hosting decision (ADR-0008).

- Windows: `winget install Gyan.FFmpeg`. Debian and Ubuntu: the package `ffmpeg` (checked: 6.1 of Ubuntu 24.04, 9.1 on Windows).
- macOS: check a build with `ffmpeg -filters`: not every one has `zscale`.
- Not in `PATH`: set `FFMPEG_PATH` and `FFPROBE_PATH`.

## Deleting

Deleting hides an item at once. The job `media-purge` deletes its public files 30 days later, by the keys in the database; until then it can be restored. After 30 days it cannot, even if the job has not run or failed halfway. Private files stay. Deleting a draft product deletes its media the same way, but without a way to restore it.

An item whose job was lost stays `processing` (pg-boss drops jobs that nobody took for about two weeks): delete it and upload the file again.
