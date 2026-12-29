import { loadDatabaseUrl, loadPort } from "./config";
import type { JobWorkerOptions } from "./jobs/job-worker";
import { DEFAULT_AVIF_EFFORT, type ImageSettings } from "./media/image-pipeline";
import {
  loadMediaStorageConfig,
  type MediaStorageConfig,
} from "./media-storage/media-storage.config";

/** Only what the worker uses: it needs none of the admin sign-in settings or secrets of the API. */
export interface WorkerConfig {
  databaseUrl: string;
  mediaStorage: MediaStorageConfig;
  jobs: JobWorkerOptions;
  images: ImageSettings;
}

export function loadWorkerConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  return {
    databaseUrl: loadDatabaseUrl(env),
    mediaStorage: loadMediaStorageConfig(env, {
      isProduction: env.NODE_ENV === "production",
      port: loadPort(env),
    }),
    jobs: {
      concurrency: loadInteger(env, "WORKER_CONCURRENCY", { fallback: 2, max: 32 }),
      shutdownTimeoutSeconds: loadInteger(env, "WORKER_SHUTDOWN_TIMEOUT_SECONDS", {
        fallback: 30,
        max: 3600,
      }),
    },
    images: {
      threads: loadInteger(env, "WORKER_IMAGE_THREADS", { fallback: 1, max: 32 }),
      avifEffort: loadInteger(env, "WORKER_AVIF_EFFORT", {
        fallback: DEFAULT_AVIF_EFFORT,
        min: 0,
        max: 9,
      }),
    },
  };
}

function loadInteger(
  env: NodeJS.ProcessEnv,
  name: string,
  { fallback, min = 1, max }: { fallback: number; min?: number; max: number },
): number {
  const value = env[name]?.trim();
  if (!value) return fallback;
  const number = Number(value);
  if (!/^\d+$/.test(value) || number < min || number > max) {
    throw new Error(`${name} must be an integer from ${min} to ${max}, got "${value}"`);
  }
  return number;
}
