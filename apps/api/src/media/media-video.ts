// The job for videos (ADR-0011, #75): an MP4 every browser plays, and its poster frame.
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { MEDIA_LIMITS } from "@knopagift/contracts";
import { Injectable } from "@nestjs/common";
import { PermanentJobError } from "../jobs/job-handler";
import { ProcessedImage, contentHash, posterOutputs } from "./image-pipeline";
import { MediaHandler, masterOf, type MediaResult, type MediaWithSources } from "./media-handler";
import { mediaVideoJob } from "./media-jobs";
import type { SourceRow } from "./media.repository";
import { assertLength, probeVideo, transcodeVideo, writePoster } from "./video-pipeline";

@Injectable()
export class MediaVideoHandler extends MediaHandler {
  readonly job = mediaVideoJob;

  protected async process(
    media: MediaWithSources,
    keys: string[],
    signal: AbortSignal,
  ): Promise<MediaResult> {
    // On disk, not in memory: a video has up to 200 MB, and ffmpeg needs to jump around in it.
    const directory = await mkdtemp(join(tmpdir(), "knopagift-video-"));
    try {
      return await this.processIn(directory, media, keys, signal);
    } finally {
      // Windows may hold a file for a moment after the program that used it has ended.
      // A failure here must not replace the outcome of the job.
      await rm(directory, { recursive: true, force: true, maxRetries: 5 }).catch((error: unknown) =>
        this.logger.warn(`Cannot delete ${directory}: ${String(error)}`),
      );
    }
  }

  private async processIn(
    directory: string,
    media: MediaWithSources,
    keys: string[],
    signal: AbortSignal,
  ): Promise<MediaResult> {
    const source = join(directory, "source");
    const video = join(directory, "video.mp4");
    const poster = join(directory, "poster.png");

    await this.download(masterOf(media), source, signal);
    const info = await probeVideo(source, signal);
    assertLength(info);
    const result = await transcodeVideo(source, info, video, signal);
    await writePoster(video, result, poster, signal);

    const picture = await readFile(poster);
    // Of the results, not of the source: another version of ffmpeg makes another file of it.
    const hash = contentHash(picture, { video: await hashFile(video, signal) });
    const { size } = result;
    const image = await ProcessedImage.decode(picture, size);
    const placeholder = await image.placeholder();
    const posters = posterOutputs(size).map((output) => ({
      output,
      key: `p/${media.id}/${hash}-${output.suffix}`,
    }));
    const videoKey = `p/${media.id}/${hash}-${Math.min(size.width, size.height)}.mp4`;
    keys.push(videoKey, ...posters.map(({ key }) => key));
    await this.addFiles(media.id, [
      { key: videoKey, kind: "video", format: "mp4", ...size },
      ...posters.map(({ key, output: { kind, format, width, height } }) => ({
        key,
        kind,
        format,
        width,
        height,
      })),
    ]);

    for (const { key, output } of posters) {
      signal.throwIfAborted();
      await this.putFile(key, await image.encode(output), `image/${output.format}`);
    }
    signal.throwIfAborted();
    const body = { stream: createReadStream(video), size: (await stat(video)).size };
    await this.putFile(videoKey, body, "video/mp4");
    return {
      ...info.size,
      ...placeholder,
      contentHash: hash,
      durationMs: Math.round((result.seconds ?? 0) * 1000),
    };
  }

  private async download(source: SourceRow, path: string, signal: AbortSignal): Promise<void> {
    // Checked by finalize already; a larger file could fill the disk.
    if (source.size > MEDIA_LIMITS.maxVideoBytes) {
      throw new PermanentJobError("video_too_large", `The video has ${source.size} bytes`);
    }
    await pipeline(await this.openSource(source), createWriteStream(path), { signal });
  }
}

async function hashFile(path: string, signal: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  await pipeline(createReadStream(path), hash, { signal });
  return hash.digest("hex");
}
