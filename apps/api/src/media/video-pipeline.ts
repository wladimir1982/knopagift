// Turns an uploaded video into an MP4 every browser plays, and takes its poster frame (ADR-0011,
// #75), without storage or database. Runs the programs ffmpeg and ffprobe, which must be installed:
// docs/media.md.
import { spawn } from "node:child_process";
import { MEDIA_LIMITS, type MediaFailureReason } from "@knopagift/contracts";
import { z } from "zod";
import { PermanentJobError } from "../jobs/job-handler";
import type { Size } from "./image-pipeline";

/** From the fastest with the largest files to the slowest. */
export const VIDEO_PRESETS = [
  "ultrafast",
  "superfast",
  "veryfast",
  "faster",
  "fast",
  "medium",
  "slow",
  "slower",
  "veryslow",
] as const;
export type VideoPreset = (typeof VIDEO_PRESETS)[number];

export interface VideoSettings {
  /** Names looked up in PATH, or full paths. */
  ffmpegPath: string;
  ffprobePath: string;
  threads: number;
  preset: VideoPreset;
}

export const DEFAULT_VIDEO_SETTINGS: VideoSettings = {
  ffmpegPath: "ffmpeg",
  ffprobePath: "ffprobe",
  threads: 2,
  preset: "medium",
};

let settings = DEFAULT_VIDEO_SETTINGS;

/** For the whole process, like configureImageProcessing(). */
export function configureVideoProcessing(changed: VideoSettings): void {
  settings = changed;
}

/** `transfer` values of HDR10 (and HDR10+), and of HLG. Other video is never tone-mapped. */
const HDR_TRANSFERS = new Set(["smpte2084", "arib-std-b67"]);

const LONGEST_SECONDS = MEDIA_LIMITS.maxVideoSeconds + MEDIA_LIMITS.videoToleranceSeconds;
/** An output may end up to a few frames after its source. */
const ROUNDING_SECONDS = 0.1;
/** A result this much shorter than its source means that the rest could not be decoded. */
const MISSING_SECONDS = 1;

const POSTER_AT_SECONDS = 1;

/** What ffmpeg says when the file is at fault. Anything else, such as a full disk, is retried. */
const DAMAGED =
  /invalid data found|moov atom not found|decode error rate|could not find codec parameters|no decoder found|decoder .*not found|does not contain any stream|picture size .* is invalid/i;

/** The machine's fault, even if the file has damaged frames too. */
const OUT_OF_RESOURCES = /no space left|cannot allocate memory/i;

export interface VideoInfo {
  /** Of the upright picture. */
  size: Size;
  /** Undefined when the file does not say, as recordings made in a browser. */
  seconds: number | undefined;
  /** Of the picture alone, without sound that goes on after it; WebM does not say. */
  pictureSeconds: number | undefined;
  /** Index of the stream with the picture. */
  stream: number;
  codec: string;
  /** Such as `bt709`; undefined when not declared. */
  matrix: string | undefined;
  transfer: string | undefined;
}

const ProbeSchema = z.object({
  streams: z
    .array(
      z.object({
        index: z.number().int(),
        codec_type: z.string().optional(),
        codec_name: z.string().optional(),
        width: z.number().int().optional(),
        height: z.number().int().optional(),
        sample_aspect_ratio: z.string().optional(),
        color_space: z.string().optional(),
        color_transfer: z.string().optional(),
        duration: z.string().optional(),
        disposition: z.object({ attached_pic: z.number().optional() }).optional(),
        side_data_list: z.array(z.object({ rotation: z.number().optional() })).optional(),
      }),
    )
    .default([]),
  format: z.object({ duration: z.string().optional() }).default({}),
});

/** Reads the file's header. Refuses a file without a picture or one that cannot be read. */
export async function probeVideo(path: string, signal: AbortSignal): Promise<VideoInfo> {
  const output = await run(
    settings.ffprobePath,
    ["-v", "error", "-of", "json", "-show_format", "-show_streams", ...input(path)],
    signal,
  );
  const { streams, format } = ProbeSchema.parse(JSON.parse(output));
  // A cover picture is a video stream too.
  const video = streams.find(
    ({ codec_type, disposition }) => codec_type === "video" && !disposition?.attached_pic,
  );
  if (!video) throw videoFailure("video_no_stream", "The file has no video stream");
  const { width, height, codec_name: codec } = video;
  if (!width || !height || !codec) {
    throw videoFailure("video_unreadable", "The video stream has no size or an unknown codec");
  }
  if (width * height > MEDIA_LIMITS.maxImagePixels) {
    throw videoFailure("video_unreadable", `The picture has ${width} × ${height} pixels`);
  }
  const shown = { width: Math.round(width * pixelAspect(video.sample_aspect_ratio)), height };
  const rotation = video.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ?? 0;
  const sideways = Math.abs(rotation) % 180 === 90;
  return {
    size: sideways ? { width: shown.height, height: shown.width } : shown,
    seconds: positive(video.duration) ?? positive(format.duration),
    pictureSeconds: positive(video.duration),
    stream: video.index,
    codec,
    matrix: declared(video.color_space),
    transfer: declared(video.color_transfer),
  };
}

/** Refuses a video that is too long, when its header says so. */
export function assertLength({ seconds }: VideoInfo): void {
  if (seconds !== undefined && seconds > LONGEST_SECONDS) throw tooLong(seconds);
}

/** At most 1080 pixels on the short side, never enlarged, and even as H.264 needs it. */
export function videoSize({ width, height }: Size): Size {
  const factor = Math.min(1, MEDIA_LIMITS.maxVideoSide / Math.min(width, height));
  const even = (side: number) => Math.max(2, 2 * Math.round((side * factor) / 2));
  return { width: even(width), height: even(height) };
}

/**
 * Writes the MP4 to `output` and returns what it became. No metadata of the source gets through:
 * neither tags (GPS of a phone), nor chapters, nor data tracks.
 */
export async function transcodeVideo(
  source: string,
  info: VideoInfo,
  output: string,
  signal: AbortSignal,
): Promise<VideoInfo> {
  assertLength(info);
  const threads = String(settings.threads);
  await run(
    settings.ffmpegPath,
    [
      ...FFMPEG_QUIET,
      ...["-filter_threads", threads, "-threads", threads],
      ...["-max_pixels", String(MEDIA_LIMITS.maxImagePixels)],
      // Turns the picture upright by itself.
      ...input(source),
      ...["-map", `0:${info.stream}`, "-map", "0:a:0?", "-sn", "-dn"],
      ...["-map_metadata", "-1", "-map_chapters", "-1", "-fflags", "+bitexact"],
      ...["-vf", videoFilters(info)],
      ...["-c:v", "libx264", "-profile:v", "high", "-preset", settings.preset, "-crf", "23"],
      ...["-maxrate", "6M", "-bufsize", "12M", "-threads", threads],
      ...["-c:a", "aac", "-b:a", "128k", "-ac", "2"],
      // A header may lie about the length: a little over the limit is enough to notice.
      ...["-t", String(LONGEST_SECONDS + 1)],
      ...["-movflags", "+faststart", "-f", "mp4", output],
    ],
    signal,
  );
  const result = await probeVideo(output, signal);
  const { seconds } = result;
  if (seconds === undefined) {
    throw videoFailure("video_unreadable", "No picture could be decoded");
  }
  if (seconds > LONGEST_SECONDS + ROUNDING_SECONDS) throw tooLong(seconds);
  if (info.pictureSeconds !== undefined && seconds < info.pictureSeconds - MISSING_SECONDS) {
    throw videoFailure(
      "video_unreadable",
      `Only ${seconds} of ${info.pictureSeconds} s could be decoded`,
    );
  }
  return result;
}

/**
 * One frame as PNG, at about a second: the first one is often blurred. Taken from the finished
 * MP4, so it is upright, in SDR and looks like the video that replaces it.
 */
export async function writePoster(
  video: string,
  info: VideoInfo,
  output: string,
  signal: AbortSignal,
): Promise<void> {
  // Browsers read colours that are not declared as BT.709; ffmpeg would not.
  const matrix = info.matrix === undefined ? "bt709" : "auto";
  const at = Math.min(POSTER_AT_SECONDS, (info.seconds ?? 0) / 2);
  await run(
    settings.ffmpegPath,
    [
      ...FFMPEG_QUIET,
      ...input(video),
      // The picture may start after the sound. The last frame up to that time, so that a video of a single frame has a poster too.
      ...[
        "-vf",
        `setpts=PTS-STARTPTS,trim=end=${at + 0.001},reverse,scale=in_color_matrix=${matrix}`,
      ],
      ...["-frames:v", "1", "-pix_fmt", "rgb24", "-c:v", "png", "-f", "image2", output],
    ],
    signal,
  );
}

/** What is missing for videos, for the log of a starting worker; empty when all is well. */
export async function missingVideoTools(): Promise<string[]> {
  const { ffmpegPath, ffprobePath } = settings;
  // A program that hangs must not keep the worker from starting.
  const signal = AbortSignal.timeout(10_000);
  const ask = async (program: string, option: string): Promise<string | undefined> => {
    try {
      return await run(program, ["-hide_banner", option], signal);
    } catch {
      return undefined;
    }
  };
  const [filters, encoders, probe] = await Promise.all([
    ask(ffmpegPath, "-filters"),
    ask(ffmpegPath, "-encoders"),
    ask(ffprobePath, "-version"),
  ]);
  const missing: string[] = [];
  if (filters === undefined || encoders === undefined) {
    missing.push(`the program ffmpeg ("${ffmpegPath}")`);
  } else {
    for (const name of ["zscale", "tonemap"]) {
      if (!filters.includes(` ${name} `)) missing.push(`the ffmpeg filter ${name}`);
    }
    if (!encoders.includes(" libx264 ")) missing.push("the ffmpeg encoder libx264");
  }
  if (probe === undefined) missing.push(`the program ffprobe ("${ffprobePath}")`);
  return missing;
}

const FFMPEG_QUIET = ["-hide_banner", "-nostdin", "-v", "error", "-y"];

/** Only containers the shop accepts, and only this file: a playlist could name others. */
function input(path: string): string[] {
  const formats = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm";
  return ["-protocol_whitelist", "file", "-format_whitelist", formats, "-i", path];
}

export function videoFilters({ size, transfer }: VideoInfo): string {
  const { width, height } = videoSize(size);
  const filters = [`fps=fps='min(${MEDIA_LIMITS.maxVideoFrameRate},source_fps)'`];
  if (transfer !== undefined && HDR_TRANSFERS.has(transfer)) {
    filters.push(
      // Phones do not always declare the other two; both kinds of HDR use BT.2020.
      `zscale=w=${width}:h=${height}:tin=${transfer}:pin=bt2020:min=bt2020nc:t=linear:npl=100`,
      "format=gbrpf32le",
      "zscale=p=bt709",
      "tonemap=tonemap=hable:desat=0",
      "zscale=t=bt709:m=bt709:r=tv",
      // Otherwise the encoder would still declare the brightness of the HDR original.
      "sidedata=mode=delete:type=MASTERING_DISPLAY_METADATA",
      "sidedata=mode=delete:type=CONTENT_LIGHT_LEVEL",
    );
  } else {
    filters.push(`scale=w=${width}:h=${height}:out_range=tv`);
  }
  filters.push("setsar=1", "format=yuv420p");
  return filters.join(",");
}

/** Runs a program to its end and returns what it printed. */
function run(program: string, args: readonly string[], signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(program, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let output = "";
    let errors = "";
    child.stdout.setEncoding("utf8").on("data", (text: string) => (output += text));
    // A damaged file can give a message for every frame; the last ones say why it ended.
    child.stderr.setEncoding("utf8").on("data", (text: string) => {
      errors = (errors + text).slice(-4000);
    });
    const kill = () => child.kill("SIGKILL");
    signal.addEventListener("abort", kill, { once: true });
    child.on("error", (error) => {
      // Could not be started. A running program ends with "close".
      if (child.pid === undefined) {
        signal.removeEventListener("abort", kill);
        reject(new Error(`Cannot run ${program}: ${error.message}`, { cause: error }));
      }
    });
    // Not before it has ended: until then it holds its files open.
    child.on("close", (code, killedBy) => {
      signal.removeEventListener("abort", kill);
      if (signal.aborted) reject(signal.reason as Error);
      else if (code === 0) resolve(output);
      else if (killedBy === null && !OUT_OF_RESOURCES.test(errors) && DAMAGED.test(errors)) {
        reject(videoFailure("video_unreadable", errors.trim()));
      } else {
        reject(new Error(`${program} ended with ${killedBy ?? code}: ${errors.trim()}`));
      }
    });
  });
}

/** Of one stored pixel: some cameras store a picture narrower than it is shown. */
function pixelAspect(ratio: string | undefined): number {
  const [x = 0, y = 0] = (ratio ?? "").split(":").map(Number);
  return x > 0 && y > 0 ? x / y : 1;
}

function positive(value: string | undefined): number | undefined {
  const number = Number(value);
  return number > 0 ? number : undefined;
}

function declared(value: string | undefined): string | undefined {
  return value === "unknown" ? undefined : value;
}

function tooLong(seconds: number): PermanentJobError {
  return videoFailure("video_too_long", `The video is ${seconds.toFixed(1)} s long`);
}

function videoFailure(code: MediaFailureReason, message: string): PermanentJobError {
  return new PermanentJobError(code, message);
}
