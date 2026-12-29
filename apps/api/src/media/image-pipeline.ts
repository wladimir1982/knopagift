// Turns an uploaded photo into its public files (ADR-0011, #74), without storage or database. Only
// the worker imports it, so the API never loads libvips.
//
// The source is decoded once, to upright sRGB pixels; everything else is made from those pixels.
// They carry no metadata, so none (EXIF with GPS, XMP, IPTC, colour profiles) can reach a public
// file.
import { createHash } from "node:crypto";
import {
  IMAGE_WIDTHS,
  MEDIA_LIMITS,
  OG_IMAGE_SIZE,
  SPIN_FRAME_WIDTHS,
  type MediaFailureReason,
  type MediaFileFormat,
  type MediaFileKind,
} from "@knopagift/contracts";
import sharp, { type Sharp } from "sharp";
import { rgbaToThumbHash } from "thumbhash";
import { PermanentJobError } from "../jobs/job-handler";

/** The bars of a link preview and what is behind a transparent one. A design token after E1. */
export const OG_BACKGROUND = "#ffffff";

/**
 * Effort 4 takes 5 to 8 times longer than 2 for files 10–15% smaller. Changed with
 * WORKER_AVIF_EFFORT.
 */
export const DEFAULT_AVIF_EFFORT = 2;

/** Part of the content hash: changing a setting gives new URLs. */
const encoding = {
  avif: { quality: 60, effort: DEFAULT_AVIF_EFFORT },
  webp: { quality: 82, effort: 4, smartSubsample: true },
  jpeg: { quality: 85, progressive: true },
};

/** The highest picture WebP and AVIF encoders take. */
const MAX_ENCODED_HEIGHT = 16_383;

/** ThumbHash takes at most 100 × 100 pixels. */
const THUMB_SIDE = 100;

export interface Size {
  width: number;
  height: number;
}

/** One public file to make; `suffix` ends its key after the content hash. */
export interface ImageOutput extends Size {
  kind: Exclude<MediaFileKind, "video">;
  format: Exclude<MediaFileFormat, "mp4">;
  suffix: string;
}

export interface Placeholder {
  /** `#rrggbb`. */
  dominantColor: string;
  /** Base64. */
  thumbHash: string;
}

export interface ImageSettings {
  /** Threads libvips uses for one image. */
  threads: number;
  /** From 0, the fastest, to 9, the smallest files. */
  avifEffort: number;
}

/** For the whole process. Without the cache, libvips keeps no memory between photos. */
export function configureImageProcessing({ threads, avifEffort }: ImageSettings): void {
  sharp.cache(false);
  sharp.concurrency(threads);
  encoding.avif.effort = avifEffort;
}

/** The upright size of a photo from its header. Refuses one the pipeline must not decode. */
export async function measureImage(source: Buffer): Promise<Size> {
  const { autoOrient } = await readable(() =>
    // Checked below, with a reason of its own. Only the header is read here.
    sharp(source, { limitInputPixels: false }).metadata(),
  );
  const { width, height } = autoOrient;
  if (width * height > MEDIA_LIMITS.maxImagePixels) {
    throw imageFailure("image_too_many_pixels", `The image has ${width} × ${height} pixels`);
  }
  if (Math.min(width, height) < MEDIA_LIMITS.minImageSide) {
    throw imageFailure("image_too_small", `The image has ${width} × ${height} pixels`);
  }
  return { width, height };
}

/** The size every frame of a 360° set gets: it fits into each of them, so none is enlarged. */
export function commonSize(frames: readonly Size[]): Size {
  return {
    width: Math.min(...frames.map(({ width }) => width)),
    height: Math.min(...frames.map(({ height }) => height)),
  };
}

/** The files of a photo; `og` adds the link preview. */
export function photoOutputs(size: Size, { og }: { og: boolean }): ImageOutput[] {
  const outputs = responsiveOutputs(size, IMAGE_WIDTHS);
  if (og) outputs.push({ kind: "og", format: "jpeg", suffix: "og.jpg", ...OG_IMAGE_SIZE });
  return outputs;
}

export function frameOutputs(size: Size): ImageOutput[] {
  return responsiveOutputs(size, SPIN_FRAME_WIDTHS);
}

/** The still picture of a video. A video has no smallest size, so a tiny one gets its own width. */
export function posterOutputs(size: Size): ImageOutput[] {
  const widths = size.width < IMAGE_WIDTHS[0] ? [size.width] : IMAGE_WIDTHS;
  return responsiveOutputs(size, widths).map((output) => ({
    ...output,
    kind: "poster",
    suffix: `poster-${output.suffix}`,
  }));
}

function responsiveOutputs(size: Size, widths: readonly number[]): ImageOutput[] {
  return (
    widths
      .filter((width) => width <= size.width)
      .flatMap((width) => {
        const height = Math.max(1, Math.round((size.height * width) / size.width));
        return (["avif", "webp"] as const).map((format) => ({
          kind: "image" as const,
          format,
          suffix: `${width}.${format}`,
          width,
          height,
        }));
      })
      // Only an extremely tall picture, such as a long screenshot, loses its large widths.
      .filter(({ height }) => height <= MAX_ENCODED_HEIGHT)
  );
}

/** Changes with the photo, with how it is processed and with `context`. */
export function contentHash(source: Buffer, context: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify([encoding, OG_BACKGROUND, context]))
    .update(source)
    .digest("hex")
    .slice(0, 16);
}

/** A decoded photo. */
export class ProcessedImage {
  private constructor(private readonly pixels: Sharp) {}

  /** Decodes a photo that measureImage() accepted, scaled down to cover `size`, then cropped to it. */
  static async decode(source: Buffer, size: Size): Promise<ProcessedImage> {
    const { data, info } = await readable(() =>
      // "error": a phone photo with a harmless warning is fine, an incomplete file is not.
      sharp(source, { limitInputPixels: MEDIA_LIMITS.maxImagePixels, failOn: "error" })
        .autoOrient()
        .resize({ ...size, fit: "cover" })
        .toColourspace("srgb")
        .raw()
        .toBuffer({ resolveWithObject: true }),
    );
    const { width, height, channels } = info;
    return new ProcessedImage(sharp(data, { raw: { width, height, channels } }));
  }

  async encode({ kind, format, width, height }: ImageOutput): Promise<Buffer> {
    const image = this.pixels.clone();
    if (kind === "og") {
      image
        .resize({ width, height, fit: "contain", background: OG_BACKGROUND })
        .flatten({ background: OG_BACKGROUND });
    } else {
      image.resize({ width, height, fit: "fill" });
    }
    return image.toFormat(format, encoding[format]).toBuffer();
  }

  async placeholder(): Promise<Placeholder> {
    const { data, info } = await this.pixels
      .clone()
      .resize({ width: THUMB_SIDE, height: THUMB_SIDE, fit: "inside" })
      .toColourspace("srgb")
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    return {
      dominantColor: dominantColor(data),
      thumbHash: Buffer.from(rgbaToThumbHash(info.width, info.height, data)).toString("base64"),
    };
  }
}

/**
 * The average of the most common group of similar colours. Not stats() of sharp: it counts
 * transparent pixels too.
 */
function dominantColor(rgba: Buffer): string {
  const groups = new Map<number, { weight: number; sums: [number, number, number] }>();
  for (let offset = 0; offset < rgba.length; offset += 4) {
    const [red = 0, green = 0, blue = 0, alpha = 0] = rgba.subarray(offset, offset + 4);
    if (alpha === 0) continue;
    const key = ((red >> 4) << 8) | ((green >> 4) << 4) | (blue >> 4);
    const group = groups.get(key) ?? { weight: 0, sums: [0, 0, 0] };
    group.weight += alpha;
    group.sums[0] += red * alpha;
    group.sums[1] += green * alpha;
    group.sums[2] += blue * alpha;
    groups.set(key, group);
  }
  const [first, ...others] = groups.values();
  if (!first) return OG_BACKGROUND; // Nothing but transparency.
  const { weight, sums } = others.reduce((a, b) => (b.weight > a.weight ? b : a), first);
  const hex = sums.map((sum) =>
    Math.round(sum / weight)
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${hex.join("")}`;
}

async function readable<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // Not the photo's fault: the job is retried.
    if (/memory|allocat/i.test(message)) throw error;
    throw imageFailure("image_unreadable", message, error);
  }
}

function imageFailure(
  code: MediaFailureReason,
  message: string,
  cause?: unknown,
): PermanentJobError {
  return new PermanentJobError(code, message, { cause });
}
