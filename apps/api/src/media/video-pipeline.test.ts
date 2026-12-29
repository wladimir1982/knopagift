// What needs no ffmpeg; the rest is in test/video-pipeline.integration.test.ts.
import { describe, expect, it } from "vitest";
import { posterOutputs } from "./image-pipeline";
import { assertLength, videoFilters, videoSize, type VideoInfo } from "./video-pipeline";

const info = (changes: Partial<VideoInfo> = {}): VideoInfo => ({
  size: { width: 1920, height: 1080 },
  seconds: 10,
  pictureSeconds: 10,
  stream: 0,
  codec: "hevc",
  matrix: "bt709",
  transfer: "bt709",
  ...changes,
});

describe("the video pipeline", () => {
  it.each([
    [3840, 2160, 1920, 1080],
    [2160, 3840, 1080, 1920],
    [1080, 1920, 1080, 1920],
    [2400, 1080, 2400, 1080],
    [641, 361, 642, 362],
    [320, 240, 320, 240],
  ])("makes %i × %i into %i × %i", (width, height, toWidth, toHeight) => {
    expect(videoSize({ width, height })).toEqual({ width: toWidth, height: toHeight });
  });

  it.each(["smpte2084", "arib-std-b67"])("tone-maps %s", (transfer) => {
    expect(videoFilters(info({ transfer }))).toContain("tonemap");
  });

  it.each(["bt709", "bt2020-10", undefined])("does not tone-map %s", (transfer) => {
    expect(videoFilters(info({ transfer }))).not.toContain("tonemap");
  });

  it("allows half a second over the limit", () => {
    expect(() => assertLength(info({ seconds: 60.5 }))).not.toThrow();
    expect(() => assertLength(info({ seconds: undefined }))).not.toThrow();
    expect(() => assertLength(info({ seconds: 60.6 }))).toThrow("60.6 s long");
  });

  it("makes posters of the usual widths, and at least one", () => {
    const describeAll = (width: number, height: number) =>
      posterOutputs({ width, height }).map(({ kind, suffix }) => `${kind} ${suffix}`);
    expect(describeAll(1080, 1920)).toEqual(
      [320, 480, 640, 960].flatMap((width) => [
        `poster poster-${width}.avif`,
        `poster poster-${width}.webp`,
      ]),
    );
    expect(describeAll(240, 320)).toEqual(["poster poster-240.avif", "poster poster-240.webp"]);
  });
});
