import { describe, expect, it } from "vitest";
import { loadWorkerConfig } from "./worker.config";

const DATABASE_URL = "postgres://user:secret@127.0.0.1:5432/knopagift";

describe("loadWorkerConfig", () => {
  it("has defaults outside production", () => {
    const config = loadWorkerConfig({ NODE_ENV: "development" });
    expect(config.jobs).toEqual({ concurrency: 2, shutdownTimeoutSeconds: 30 });
    expect(config.images).toEqual({ threads: 1, avifEffort: 2 });
    expect(config.videos).toEqual({
      ffmpegPath: "ffmpeg",
      ffprobePath: "ffprobe",
      threads: 2,
      preset: "medium",
    });
    expect(config.mediaStorage.driver).toBe("local");
  });

  it("reads the concurrency, the shutdown limit and the image settings", () => {
    const config = loadWorkerConfig({
      WORKER_CONCURRENCY: "4",
      WORKER_SHUTDOWN_TIMEOUT_SECONDS: "120",
      WORKER_IMAGE_THREADS: "3",
      WORKER_AVIF_EFFORT: "0",
    });
    expect(config.jobs).toEqual({ concurrency: 4, shutdownTimeoutSeconds: 120 });
    expect(config.images).toEqual({ threads: 3, avifEffort: 0 });
  });

  it.each(["0", "-1", "1.5", "33", "many"])("refuses WORKER_CONCURRENCY=%s", (value) => {
    expect(() => loadWorkerConfig({ WORKER_CONCURRENCY: value })).toThrow(
      /WORKER_CONCURRENCY must be an integer from 1 to 32/,
    );
  });

  it.each(["-1", "10", "fast"])("refuses WORKER_AVIF_EFFORT=%s", (value) => {
    expect(() => loadWorkerConfig({ WORKER_AVIF_EFFORT: value })).toThrow(
      /WORKER_AVIF_EFFORT must be an integer from 0 to 9/,
    );
  });

  it("reads the video settings", () => {
    const config = loadWorkerConfig({
      FFMPEG_PATH: "/opt/ffmpeg",
      FFPROBE_PATH: "/opt/ffprobe",
      WORKER_VIDEO_THREADS: "4",
      WORKER_VIDEO_PRESET: "veryfast",
    });
    expect(config.videos).toEqual({
      ffmpegPath: "/opt/ffmpeg",
      ffprobePath: "/opt/ffprobe",
      threads: 4,
      preset: "veryfast",
    });
  });

  it("refuses an unknown WORKER_VIDEO_PRESET", () => {
    expect(() => loadWorkerConfig({ WORKER_VIDEO_PRESET: "quick" })).toThrow(
      /WORKER_VIDEO_PRESET must be one of ultrafast/,
    );
  });

  it("needs the database and the media storage in production, but no admin settings", () => {
    const production = { NODE_ENV: "production", DATABASE_URL };
    expect(() => loadWorkerConfig({ NODE_ENV: "production" })).toThrow(/DATABASE_URL is required/);
    expect(() => loadWorkerConfig(production)).toThrow(/MEDIA_STORAGE is required/);
    const config = loadWorkerConfig({
      ...production,
      MEDIA_STORAGE: "s3",
      MEDIA_S3_ENDPOINT: "https://account.r2.invalid",
      MEDIA_S3_ACCESS_KEY_ID: "test-access-key",
      MEDIA_S3_SECRET_ACCESS_KEY: "test-secret-key",
      MEDIA_PUBLIC_URL: "https://media.invalid",
    });
    expect(config.databaseUrl).toBe(DATABASE_URL);
    expect(config.mediaStorage.driver).toBe("s3");
  });
});
