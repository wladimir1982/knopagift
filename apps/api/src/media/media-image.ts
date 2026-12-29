// The job for photos and 360° sets (ADR-0011, #74): reads the uploaded files from the private
// bucket and writes the public ones.
import { buffer } from "node:stream/consumers";
import { Injectable } from "@nestjs/common";
import {
  ProcessedImage,
  commonSize,
  contentHash,
  frameOutputs,
  measureImage,
  photoOutputs,
  type ImageOutput,
  type Placeholder,
  type Size,
} from "./image-pipeline";
import { MediaHandler, masterOf, type MediaResult, type MediaWithSources } from "./media-handler";
import { mediaImageJob } from "./media-jobs";
import type { SourceRow } from "./media.repository";

interface PublishedImage {
  hash: string;
  keys: string[];
  placeholder: Placeholder;
}

@Injectable()
export class MediaImageHandler extends MediaHandler {
  readonly job = mediaImageJob;

  protected async process(
    media: MediaWithSources,
    keys: string[],
    signal: AbortSignal,
  ): Promise<MediaResult> {
    if (media.type === "spin") {
      const frames = media.sources.filter(({ role }) => role === "frame");
      return this.processFrames(frames, keys, signal);
    }
    // An AI-generated image is never primary, so it needs no link preview.
    const og = media.provenance !== "ai_generated";
    return this.processPhoto(masterOf(media), og, keys, signal);
  }

  private async processPhoto(
    master: SourceRow,
    og: boolean,
    keys: string[],
    signal: AbortSignal,
  ): Promise<MediaResult> {
    const source = await this.read(master);
    const size = await measureImage(source);
    const outputs = photoOutputs(size, { og });
    const image = await this.publish({ row: master, source, size, outputs, signal });
    keys.push(...image.keys);
    return { ...size, ...image.placeholder, contentHash: image.hash };
  }

  private async processFrames(
    frames: readonly SourceRow[],
    keys: string[],
    signal: AbortSignal,
  ): Promise<MediaResult> {
    // All frames are measured first: their common size is needed, and a set with a frame
    // that is too small is refused before anything is public. (An incomplete file has a good header
    // and fails later.) Read twice instead of kept: 72 frames do not fit in memory.
    const sizes: Size[] = [];
    for (const frame of frames) {
      signal.throwIfAborted();
      sizes.push(await measureImage(await this.read(frame)));
    }
    const size = commonSize(sizes);
    const outputs = frameOutputs(size);
    const images: PublishedImage[] = [];
    for (const row of frames) {
      signal.throwIfAborted();
      const source = await this.read(row);
      const image = await this.publish({ row, source, size, outputs, signal });
      keys.push(...image.keys);
      images.push(image);
    }
    const [first] = images;
    if (!first) throw new Error("The 360° set has no frames");
    const hashes = images.map(({ hash }) => hash).join();
    return { ...size, ...first.placeholder, contentHash: contentHash(Buffer.from(hashes), size) };
  }

  /** Makes the public files of one source, one at a time: a photo uses a predictable share of CPU. */
  private async publish({
    row,
    source,
    size,
    outputs,
    signal,
  }: {
    row: SourceRow;
    source: Buffer;
    size: Size;
    outputs: readonly ImageOutput[];
    signal: AbortSignal;
  }): Promise<PublishedImage> {
    const { mediaId, position, role } = row;
    // The position keeps the keys of equal frames apart.
    const hash = contentHash(source, { size, position });
    const image = await ProcessedImage.decode(source, size);
    const placeholder = await image.placeholder();
    const files = outputs.map((output) => ({
      output,
      key: `p/${mediaId}/${hash}-${output.suffix}`,
    }));
    await this.addFiles(
      mediaId,
      files.map(({ key, output: { kind, format, width, height } }) => ({
        key,
        frameId: role === "frame" ? row.id : null,
        kind,
        format,
        width,
        height,
      })),
    );
    for (const { key, output } of files) {
      signal.throwIfAborted();
      await this.putFile(key, await image.encode(output), `image/${output.format}`);
    }
    return { hash, keys: files.map(({ key }) => key), placeholder };
  }

  private async read(source: SourceRow): Promise<Buffer> {
    return buffer(await this.openSource(source));
  }
}
