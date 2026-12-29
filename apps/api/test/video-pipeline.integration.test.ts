// The video pipeline with the real ffmpeg (#75). Here and not next to the code: `pnpm test` needs
// no other programs.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import {
  DEFAULT_VIDEO_SETTINGS,
  configureVideoProcessing,
  missingVideoTools,
  probeVideo,
  transcodeVideo,
  writePoster,
} from "../src/media/video-pipeline";
import {
  GPS,
  HEVC,
  SECRET_METADATA,
  describe as describeFile,
  ffmpeg,
  writeVideo,
} from "./support/video-samples";

let directory: string;
const file = (name: string) => join(directory, name);
const { signal } = new AbortController();

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), "knopagift-video-test-"));
});
beforeEach(() => configureVideoProcessing({ ...DEFAULT_VIDEO_SETTINGS, preset: "ultrafast" }));
afterEach(() => configureVideoProcessing(DEFAULT_VIDEO_SETTINGS));
afterAll(() => rm(directory, { recursive: true, force: true }));

/** The result of a source in the test's directory, with its poster. */
async function convert(source: string) {
  const [video, poster] = [file(`${source}.out.mp4`), file(`${source}.png`)];
  const info = await probeVideo(file(source), signal);
  const result = await transcodeVideo(file(source), info, video, signal);
  await writePoster(video, result, poster, signal);
  const { streams, format } = await describeFile(video);
  const picture = streams.find(({ codec_type }) => codec_type === "video");
  const sound = streams.find(({ codec_type }) => codec_type === "audio");
  return { info, result, streams, format, picture, sound, video, poster };
}

async function pixelAt(poster: string, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(poster).raw().toBuffer({ resolveWithObject: true });
  const column = Math.floor(x * info.width);
  const offset = (Math.floor(y * info.height) * info.width + column) * info.channels;
  return [...data.subarray(offset, offset + 3)];
}

function expectNear(pixel: number[], expected: number[]): void {
  expected.forEach((value, index) => {
    expect(Math.abs((pixel[index] ?? -1000) - value), `${pixel.join()} is ${expected.join()}`)
      // Two lossy encodings of the picture.
      .toBeLessThan(16);
  });
}
const RED = [200, 30, 30];
const BLUE = [30, 60, 200];

it("turns HEVC of a phone into H.264 with AAC, ready to stream", async () => {
  await writeVideo(file("phone.mp4"), { rate: 60, seconds: 2 });
  const { info, result, picture, sound, video, poster } = await convert("phone.mp4");
  expect(info.codec).toBe("hevc");
  expect(picture).toMatchObject({
    codec_name: "h264",
    pix_fmt: "yuv420p",
    width: 640,
    height: 360,
    r_frame_rate: "30/1",
  });
  expect(sound).toMatchObject({ codec_name: "aac", channels: 2 });
  expect(result.seconds).toBeCloseTo(2, 1);
  const bytes = await readFile(video);
  // +faststart: the index comes before the pictures.
  expect(bytes.indexOf("moov")).toBeLessThan(bytes.indexOf("mdat"));
  expectNear(await pixelAt(poster, 0.5, 0.25), RED);
  expectNear(await pixelAt(poster, 0.5, 0.75), BLUE);
});

it("encodes with the High profile", async () => {
  // The fastest preset, which the other tests use, leaves out what makes it High.
  configureVideoProcessing(DEFAULT_VIDEO_SETTINGS);
  await writeVideo(file("profile.mp4"), { sound: false });
  expect((await convert("profile.mp4")).picture).toMatchObject({ profile: "High" });
});

it("accepts sound that is longer than the picture", async () => {
  await ffmpeg(
    ...["-f", "lavfi", "-i", "testsrc2=s=320x240:d=1", "-f", "lavfi", "-i", "sine=d=3"],
    ...["-c:v", "libvpx", "-deadline", "realtime", "-c:a", "libopus", file("sound.webm")],
  );
  expect((await convert("sound.webm")).result.seconds).toBeCloseTo(1, 1);
});

it("has a poster when the picture starts after the sound", async () => {
  await writeVideo(file("prompt.mp4"));
  await ffmpeg(
    ...["-itsoffset", "2", "-i", file("prompt.mp4"), "-i", file("prompt.mp4")],
    ...["-map", "0:v", "-map", "1:a", "-c", "copy", file("late.mp4")],
  );
  const { poster } = await convert("late.mp4");
  expectNear(await pixelAt(poster, 0.5, 0.25), RED);
});

it("brings full-range colours to the usual range", async () => {
  const picture = "color=c=0xc81e1e:s=320x240:d=0.2,scale=out_color_matrix=bt709:out_range=pc";
  await ffmpeg(
    ...["-f", "lavfi", "-i", `${picture},format=yuvj420p,setparams=colorspace=bt709`],
    ...["-c:v", "libx264", file("full.mp4")],
  );
  expect(JSON.stringify(await describeFile(file("full.mp4")))).toContain("yuvj420p");
  const { picture: result, poster } = await convert("full.mp4");
  expect(result).toMatchObject({ pix_fmt: "yuv420p" });
  expectNear(await pixelAt(poster, 0.5, 0.5), RED);
});

it("removes the metadata, GPS coordinates included", async () => {
  const chapters = file("chapters.txt");
  await writeFile(
    chapters,
    ";FFMETADATA1\n[CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=500\ntitle=secret-chapter\n",
  );
  await writeVideo(file("tagged.mov"), { options: SECRET_METADATA });
  await ffmpeg(
    ...["-i", file("tagged.mov"), "-i", chapters, "-map", "0", "-map_chapters", "1"],
    ...["-c", "copy", file("secret.mov")],
  );
  const before = JSON.stringify(await describeFile(file("secret.mov")));
  for (const text of [GPS, "secret-title", "secret-chapter"]) expect(before).toContain(text);

  const { video, streams } = await convert("secret.mov");
  const bytes = await readFile(video);
  expect(bytes.includes("+11.1111")).toBe(false);
  expect(bytes.includes("secret")).toBe(false);
  expect(streams).toHaveLength(2);
});

it("keeps a vertical video at 1080 × 1920 and scales 4K down to it", async () => {
  await writeVideo(file("4k.mp4"), { width: 2160, height: 3840, seconds: 0.2, sound: false });
  const { info, picture, sound } = await convert("4k.mp4");
  expect(info.size).toEqual({ width: 2160, height: 3840 });
  expect(picture).toMatchObject({ width: 1080, height: 1920 });
  expect(sound).toBeUndefined();
});

it("turns a video upright that is stored sideways", async () => {
  await writeVideo(file("upright.mp4"), { width: 360, height: 640 });
  await ffmpeg("-i", file("upright.mp4"), "-vf", "transpose=1", ...HEVC, file("sideways.mp4"));
  await ffmpeg(
    ...["-display_rotation", "90", "-i", file("sideways.mp4")],
    ...["-c", "copy", file("rotated.mp4")],
  );
  const { info, picture, poster } = await convert("rotated.mp4");
  expect(info.size).toEqual({ width: 360, height: 640 });
  expect(picture).toMatchObject({ width: 360, height: 640 });
  expect(picture).not.toHaveProperty("side_data_list");
  expectNear(await pixelAt(poster, 0.5, 0.25), RED);
  expectNear(await pixelAt(poster, 0.5, 0.75), BLUE);
});

it.each([
  ["smpte2084", "HDR10"],
  ["arib-std-b67", "HLG"],
])("turns %s (%s) into SDR", async (transfer) => {
  const name = `${transfer}.mp4`;
  const hdr10 =
    transfer === "smpte2084"
      ? ":hdr10=1:max-cll=1000,400:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1)"
      : "";
  // Tagged as frames too: newer versions of ffmpeg ignore the options then.
  const tags = `color_primaries=bt2020:color_trc=${transfer}:colorspace=bt2020nc`;
  const pattern = `testsrc2=s=320x240:d=0.5,format=yuv420p10le,setparams=${tags}`;
  await ffmpeg(
    ...["-f", "lavfi", "-i", pattern, ...HEVC],
    ...["-x265-params", `log-level=none${hdr10}`, "-colorspace", "bt2020nc"],
    ...["-color_primaries", "bt2020", "-color_trc", transfer, file(name)],
  );
  const { info, picture } = await convert(name);
  expect(info.transfer).toBe(transfer);
  expect(picture).toMatchObject({
    pix_fmt: "yuv420p",
    color_transfer: "bt709",
    color_primaries: "bt709",
    color_space: "bt709",
  });
  expect(picture).not.toHaveProperty("side_data_list");
});

it("reads a WebM that does not say how long it is", async () => {
  await ffmpeg(
    ...["-f", "lavfi", "-i", "testsrc2=s=320x240:d=1", "-c:v", "libvpx", "-deadline", "realtime"],
    ...["-f", "webm", "-live", "1", file("live.webm")],
  );
  const { info, result } = await convert("live.webm");
  expect(info.seconds).toBeUndefined();
  expect(result.seconds).toBeCloseTo(1, 1);
});

it.each(["bt470bg", "smpte170m", "bt2020nc"])("keeps the colours of %s", async (matrix) => {
  const name = `${matrix}.mp4`;
  const picture = `color=c=0xc81e1e:s=320x240:d=0.2,scale=out_color_matrix=${matrix === "bt2020nc" ? "bt2020" : "bt601"},format=yuv420p,setparams=colorspace=${matrix}`;
  await ffmpeg("-f", "lavfi", "-i", picture, ...HEVC, "-colorspace", matrix, file(name));
  const { info, poster } = await convert(name);
  expect(info.matrix).toBe(matrix);
  expectNear(await pixelAt(poster, 0.5, 0.5), RED);
});

it("has a poster for a video of one frame", async () => {
  await writeVideo(file("frame.mp4"), { rate: 1, seconds: 1, sound: false });
  const { poster } = await convert("frame.mp4");
  expectNear(await pixelAt(poster, 0.5, 0.25), RED);
});

it("accepts 60.4 seconds and refuses more than 60.5, whatever the header says", async () => {
  const small = { width: 64, height: 64, rate: 5, sound: false, codec: "h264" } as const;
  await writeVideo(file("60.4.mp4"), { ...small, seconds: 60.4 });
  await writeVideo(file("61.mp4"), { ...small, seconds: 61 });
  expect((await convert("60.4.mp4")).result.seconds).toBeCloseTo(60.4, 0);
  await expect(convert("61.mp4")).rejects.toMatchObject({ code: "video_too_long" });

  await ffmpeg("-i", file("61.mp4"), "-c", "copy", "-f", "matroska", "-live", "1", file("61.mkv"));
  await expect(convert("61.mkv")).rejects.toMatchObject({ code: "video_too_long" });
});

it("refuses files it cannot use, each with its own reason", async () => {
  await ffmpeg("-f", "lavfi", "-i", "sine=d=1", "-c:a", "aac", file("sound.mp4"));
  await expect(convert("sound.mp4")).rejects.toMatchObject({ code: "video_no_stream" });

  await writeFile(file("text.mp4"), "not a video");
  await expect(convert("text.mp4")).rejects.toMatchObject({ code: "video_unreadable" });

  await writeVideo(file("whole.mp4"), { seconds: 3, options: ["-movflags", "+faststart"] });
  const whole = await readFile(file("whole.mp4"));
  await writeFile(file("part.mp4"), whole.subarray(0, whole.length * 0.4));
  await expect(convert("part.mp4")).rejects.toMatchObject({ code: "video_unreadable" });

  await writeFile(file("list.mp4"), `#EXTM3U\n#EXTINF:1,\n${file("whole.mp4")}\n`);
  await expect(convert("list.mp4")).rejects.toMatchObject({ code: "video_unreadable" });
});

it("stops ffmpeg when the attempt is aborted", async () => {
  await writeVideo(file("long.mp4"), { width: 1920, height: 1080, seconds: 20, codec: "h264" });
  configureVideoProcessing({ ...DEFAULT_VIDEO_SETTINGS, preset: "veryslow", threads: 1 });
  const info = await probeVideo(file("long.mp4"), signal);
  const startedAt = performance.now();
  await expect(
    transcodeVideo(file("long.mp4"), info, file("never.mp4"), AbortSignal.timeout(300)),
  ).rejects.toMatchObject({ name: "TimeoutError" });
  expect(performance.now() - startedAt).toBeLessThan(3000);
  // Ended, so on Windows too the file can be deleted.
  await rm(file("never.mp4"), { force: true });
});

it("names the tools that are missing", async () => {
  expect(await missingVideoTools()).toEqual([]);
  configureVideoProcessing({ ...DEFAULT_VIDEO_SETTINGS, ffmpegPath: "no-such-program" });
  expect(await missingVideoTools()).toEqual(['the program ffmpeg ("no-such-program")']);
  // Not the file's fault, so the job is retried.
  await writeVideo(file("fine.mp4"));
  const error: unknown = await convert("fine.mp4").catch((reason: unknown) => reason);
  expect(String(error)).toMatch(/^Error: Cannot run no-such-program/);
});
