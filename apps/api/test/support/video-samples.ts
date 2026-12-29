// Real videos for the video pipeline, made by ffmpeg: none is kept in the repository.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);

/** Clearly not a real place. */
export const GPS = "+11.1111-022.2222/";

export async function ffmpeg(...args: string[]): Promise<void> {
  await execute("ffmpeg", ["-v", "error", "-nostdin", "-y", ...args]);
}

/** The streams and the format of a file, as ffprobe tells them. */
export async function describe(path: string): Promise<{
  streams: Record<string, unknown>[];
  format: Record<string, unknown>;
}> {
  const args = ["-v", "error", "-of", "json", "-show_format", "-show_streams", "-show_chapters"];
  const { stdout } = await execute("ffprobe", [...args, path]);
  return JSON.parse(stdout) as Awaited<ReturnType<typeof describe>>;
}

export interface VideoSample {
  width?: number;
  height?: number;
  seconds?: number;
  rate?: number;
  sound?: boolean;
  codec?: "hevc" | "h264";
  /** More options of ffmpeg for the output. */
  options?: string[];
}

export const HEVC = ["-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=none"];
const H264 = ["-c:v", "libx264", "-preset", "ultrafast"];
const BT709 = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];

/** The upper half red, the lower half blue, so a test sees which way is up; HEVC like a phone's. */
export async function writeVideo(path: string, sample: VideoSample = {}): Promise<void> {
  const { width = 640, height = 360, seconds = 1, rate = 30, sound = true } = sample;
  const { codec = "hevc", options = [] } = sample;
  const picture =
    `color=c=0xc81e1e:s=${width}x${height}:r=${rate}:d=${seconds},` +
    `drawbox=y=ih/2:h=ih/2:c=0x1e3cc8:t=fill,` +
    `scale=out_color_matrix=bt709:out_range=tv,format=yuv420p`;
  await ffmpeg(
    ...["-f", "lavfi", "-i", picture],
    ...(sound ? ["-f", "lavfi", "-i", `sine=d=${seconds}`, "-c:a", "aac"] : []),
    ...(codec === "hevc" ? [...HEVC, "-tag:v", "hvc1"] : H264),
    ...BT709,
    ...options,
    path,
  );
}

/** Metadata in every place a phone or an editor may use. */
export const SECRET_METADATA = [
  ...["-metadata", `location=${GPS}`, "-metadata", "title=secret-title"],
  ...["-metadata:s:v", "handler_name=secret-handler", "-metadata:s:a", "title=secret-sound"],
];
