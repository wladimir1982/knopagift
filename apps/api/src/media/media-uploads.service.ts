// Uploads (ADR-0011, #73): a pending record with presigned URLs, then finalize, which checks what
// really arrived and queues the processing. Files never pass through the API.
import { randomBytes } from "node:crypto";
import {
  IMAGE_CONTENT_TYPES,
  MEDIA_LIMITS,
  VIDEO_CONTENT_TYPES,
  type AdminMedia,
  type CreateMediaUploadRequest,
  type CreateMediaUploadResponse,
  type CreateOriginalUploadRequest,
  type MediaContentType,
  type MediaType,
  type PresignedUpload,
  type UploadFile,
} from "@knopagift/contracts";
import { HttpStatus, Inject, Injectable, Logger } from "@nestjs/common";
import { and, eq, inArray } from "drizzle-orm";
import { requireFound } from "../catalog/edits";
import { assertNotArchived, lockProduct } from "../catalog/product.repository";
import { DATABASE, type Database, type Transaction } from "../db/database.tokens";
import { productMedia, productMediaSources } from "../db/schema";
import { ProblemException } from "../http/problem";
import { JobQueue } from "../jobs/job-queue";
import {
  MEDIA_STORAGE,
  MediaObjectNotFoundError,
  type MediaObjectRef,
  type MediaStorage,
} from "../media-storage/media-storage";
import { JOB_BY_MEDIA_TYPE } from "./media-jobs";
import { MEDIA_SIGNATURE_BYTES, detectMediaType } from "./media-type";
import {
  UPLOAD_ABANDONED_AFTER_MINUTES,
  loadOneAdminMedia,
  lockMedia,
  visiblePositions,
  type MediaRow,
  type SourceRow,
} from "./media.repository";

const UPLOAD_URL_SECONDS = 15 * 60;
/** Files of a 360° set checked at once. */
const PARALLEL_CHECKS = 8;

interface CheckedSource {
  id: string;
  key: string;
  contentType: MediaContentType;
}

@Injectable()
export class MediaUploadsService {
  private readonly logger = new Logger(MediaUploadsService.name);

  constructor(
    @Inject(DATABASE) private readonly db: Database,
    @Inject(MEDIA_STORAGE) private readonly storage: MediaStorage,
    private readonly jobs: JobQueue,
  ) {}

  /** Adds a pending item at the end of the gallery, with one upload URL for each file. */
  async create(input: CreateMediaUploadRequest): Promise<CreateMediaUploadResponse> {
    const { type, productId, provenance, files } = input;
    files.forEach((file, index) => assertUploadable(file, type, `files.${index}`));

    const { mediaId, sources } = await this.db.transaction(async (tx) => {
      assertNotArchived(await lockProduct(tx, productId));
      const gallery = await visiblePositions(tx, productId);
      assertBelowLimit(gallery, type);
      const [media] = await tx
        .insert(productMedia)
        .values({ productId, type, provenance, position: nextPosition(gallery) })
        .returning({ id: productMedia.id });
      if (!media) throw new Error("No media was created");
      const created = await tx
        .insert(productMediaSources)
        .values(
          files.map(({ contentType, size }, position) => ({
            mediaId: media.id,
            role: type === "spin" ? ("frame" as const) : ("master" as const),
            position,
            contentType,
            size,
          })),
        )
        .returning();
      return { mediaId: media.id, sources: created.sort((a, b) => a.position - b.position) };
    });
    return {
      media: await loadOneAdminMedia(this.db, this.storage, mediaId),
      uploads: await Promise.all(sources.map((source) => this.presign(source))),
    };
  }

  /**
   * Checks the uploaded files and queues the processing. Repeating it after a lost answer returns
   * the item as it is now.
   */
  async finalize(id: string): Promise<AdminMedia> {
    const media = await this.requireMedia(id);
    if (media.status === "pending") {
      assertNotAbandoned(media.createdAt);
      const sources = media.sources.filter(({ role }) => role !== "original");
      const job = JOB_BY_MEDIA_TYPE[media.type];
      // Not under the product's lock: requests waiting for it may hold every other connection.
      await this.jobs.prepare(job);
      await this.adopt(sources, media.type, async (tx, checked) => {
        const { media: current, product } = await lockMedia(tx, id);
        if (current.deletedAt) requireFound(undefined);
        // Finalized by another request in the meantime.
        if (current.status !== "pending") return false;
        // Abandoned while its files were copied: its place may be taken.
        if (!(await visiblePositions(tx, product.id)).some((item) => item.id === id)) {
          throw uploadExpired();
        }
        await saveChecked(tx, checked);
        await tx.update(productMedia).set({ status: "processing" }).where(eq(productMedia.id, id));
        await this.jobs.enqueue(job, { mediaId: id }, { tx });
        return true;
      });
    }
    return loadOneAdminMedia(this.db, this.storage, id);
  }

  /**
   * An upload URL for the unedited photo of an edited image. Once it is there it stays forever, as
   * evidence of what was photographed (ADR-0011); an unfinished upload is replaced.
   */
  async createOriginal(
    id: string,
    { file }: CreateOriginalUploadRequest,
  ): Promise<CreateMediaUploadResponse> {
    assertUploadable(file, "image", "file");
    const source = await this.db.transaction(async (tx) => {
      const { media } = await lockMedia(tx, id);
      if (media.deletedAt) requireFound(undefined);
      assertTakesOriginal(media);
      const original = and(
        eq(productMediaSources.mediaId, id),
        eq(productMediaSources.role, "original"),
      );
      const [existing] = await tx.select().from(productMediaSources).where(original);
      if (existing?.key) {
        throw new ProblemException(HttpStatus.CONFLICT, "media_original_exists");
      }
      await tx.delete(productMediaSources).where(original);
      const [created] = await tx
        .insert(productMediaSources)
        .values({ mediaId: id, role: "original", contentType: file.contentType, size: file.size })
        .returning();
      if (!created) throw new Error("No media source was created");
      return created;
    });
    return {
      media: await loadOneAdminMedia(this.db, this.storage, id),
      uploads: [await this.presign(source)],
    };
  }

  /** Checks the original and keeps it. It is never processed. */
  async finalizeOriginal(id: string): Promise<AdminMedia> {
    const media = await this.requireMedia(id);
    const original = requireFound(media.sources.find(({ role }) => role === "original"));
    if (original.key === null) {
      assertNotAbandoned(original.createdAt);
      await this.adopt([original], "image", async (tx, checked) => {
        const { media: current } = await lockMedia(tx, id);
        if (current.deletedAt) requireFound(undefined);
        const [source] = await tx
          .select({ key: productMediaSources.key })
          .from(productMediaSources)
          .where(eq(productMediaSources.id, original.id));
        // Replaced by a new upload, or finalized by another request.
        if (requireFound(source).key !== null) return false;
        await saveChecked(tx, checked);
        return true;
      });
    }
    return loadOneAdminMedia(this.db, this.storage, id);
  }

  private async requireMedia(id: string) {
    const media = requireFound(
      await this.db.query.productMedia.findFirst({
        where: { id, deletedAt: { isNull: true } },
        with: { sources: { orderBy: { position: "asc" } } },
      }),
    );
    return media;
  }

  private async presign(source: SourceRow): Promise<PresignedUpload> {
    const { expiresAt, ...upload } = await this.storage.presignPut(incomingRef(source), {
      contentType: source.contentType,
      size: source.size,
      expiresInSeconds: UPLOAD_URL_SECONDS,
    });
    return { ...upload, expiresAt: expiresAt.toISOString() };
  }

  /**
   * Copies the uploads to keys of their own, checks the copies and hands them to `commit`, in a
   * transaction. The incoming files are never trusted: their URLs work until they expire, so they
   * could be replaced after the check. Copies that are refused or not used are deleted.
   */
  private async adopt(
    sources: readonly SourceRow[],
    type: MediaType,
    commit: (tx: Transaction, checked: CheckedSource[]) => Promise<boolean>,
  ): Promise<void> {
    const copies: MediaObjectRef[] = [];
    let keep = false;
    try {
      const checked: CheckedSource[] = [];
      for (let start = 0; start < sources.length; start += PARALLEL_CHECKS) {
        const batch = sources.slice(start, start + PARALLEL_CHECKS);
        // Settled, not all: a copy that is still being made could not be deleted.
        const results = await Promise.allSettled(
          batch.map(async (source) => {
            const copy: MediaObjectRef = { bucket: "media-private", key: privateKey(source) };
            copies.push(copy);
            return this.copyAndCheck(source, copy, type);
          }),
        );
        for (const result of results) {
          if (result.status === "rejected") throw result.reason;
          checked.push(result.value);
        }
      }
      try {
        keep = await this.db.transaction((tx) => commit(tx, checked));
      } catch (error) {
        // A connection lost during COMMIT looks like a failure although the rows may be saved.
        if (!(error instanceof ProblemException)) keep = await this.mayBeSaved(checked);
        throw error;
      }
    } finally {
      if (!keep) await this.discard(copies);
    }
  }

  /** Whether the database has any of these keys; also true when it cannot tell. */
  private async mayBeSaved(checked: readonly CheckedSource[]): Promise<boolean> {
    const keys = checked.map(({ key }) => key);
    try {
      return (
        (await this.db.$count(productMediaSources, inArray(productMediaSources.key, keys))) > 0
      );
    } catch {
      this.logger.warn(`Media copies are kept, they may be in use: ${keys.join(", ")}`);
      return true;
    }
  }

  private async copyAndCheck(
    source: SourceRow,
    copy: MediaObjectRef,
    type: MediaType,
  ): Promise<CheckedSource> {
    const path = source.role === "original" ? "file" : `files.${source.position}`;
    try {
      await this.storage.copy(incomingRef(source), copy);
    } catch (error) {
      if (error instanceof MediaObjectNotFoundError) {
        throw refused(HttpStatus.CONFLICT, "media_upload_missing", path);
      }
      throw error;
    }
    const info = await this.storage.head(copy);
    if (info?.size !== source.size) {
      throw refused(HttpStatus.UNPROCESSABLE_ENTITY, "media_upload_mismatch", path);
    }
    const contentType = detectMediaType(await this.storage.readStart(copy, MEDIA_SIGNATURE_BYTES));
    assertAllowedType(contentType, type, path);
    return { id: source.id, key: copy.key, contentType };
  }

  private async discard(copies: readonly MediaObjectRef[]): Promise<void> {
    const results = await Promise.allSettled(copies.map((copy) => this.storage.delete(copy)));
    for (const result of results) {
      // The answer to the client matters more than a leftover private file.
      if (result.status === "rejected") {
        this.logger.warn(`A media copy was not deleted: ${String(result.reason)}`);
      }
    }
  }
}

/** Refuses an item of a type the product already has enough of. */
export function assertBelowLimit(gallery: readonly { type: MediaType }[], type: MediaType): void {
  const count = gallery.filter((item) => item.type === type).length;
  if (count >= MEDIA_LIMITS.perProduct[type]) {
    throw new ProblemException(HttpStatus.CONFLICT, "media_limit_reached");
  }
}

export function nextPosition(gallery: readonly { position: number }[]): number {
  return Math.max(-1, ...gallery.map(({ position }) => position)) + 1;
}

function assertTakesOriginal({ type, provenance, status }: MediaRow): void {
  if (type !== "image" || provenance !== "edited") {
    throw new ProblemException(HttpStatus.UNPROCESSABLE_ENTITY, "media_original_not_allowed");
  }
  if (status === "pending") {
    throw new ProblemException(HttpStatus.CONFLICT, "media_not_uploaded");
  }
}

/** What the browser declares, before anything is uploaded. */
function assertUploadable(file: UploadFile, type: MediaType, path: string): void {
  const declared = /^image\/hei[cf](?:-sequence)?$/.test(file.contentType)
    ? "heic"
    : file.contentType;
  assertAllowedType(declared, type, path);
  assertAllowedSize(file.size, type, path);
}

function assertAllowedType(
  contentType: string | undefined,
  type: MediaType,
  path: string,
): asserts contentType is MediaContentType {
  if (contentType === "heic" && type !== "video") {
    throw refused(HttpStatus.UNPROCESSABLE_ENTITY, "media_heic_not_supported", path);
  }
  const allowed: readonly string[] = type === "video" ? VIDEO_CONTENT_TYPES : IMAGE_CONTENT_TYPES;
  if (contentType === undefined || !allowed.includes(contentType)) {
    throw refused(HttpStatus.UNPROCESSABLE_ENTITY, "media_type_not_supported", path);
  }
}

function assertAllowedSize(size: number, type: MediaType, path: string): void {
  if (size > (type === "video" ? MEDIA_LIMITS.maxVideoBytes : MEDIA_LIMITS.maxImageBytes)) {
    throw refused(HttpStatus.UNPROCESSABLE_ENTITY, "media_too_large", path);
  }
}

function assertNotAbandoned(createdAt: Date): void {
  if (Date.now() - createdAt.getTime() > UPLOAD_ABANDONED_AFTER_MINUTES * 60_000) {
    throw uploadExpired();
  }
}

function uploadExpired(): ProblemException {
  return new ProblemException(HttpStatus.CONFLICT, "media_upload_expired");
}

function refused(
  status: HttpStatus,
  code: ConstructorParameters<typeof ProblemException>[1],
  path: string,
): ProblemException {
  return new ProblemException(status, code, undefined, [path]);
}

async function saveChecked(tx: Transaction, checked: readonly CheckedSource[]): Promise<void> {
  for (const { id, key, contentType } of checked) {
    await tx
      .update(productMediaSources)
      .set({ key, contentType })
      .where(eq(productMediaSources.id, id));
  }
}

function incomingRef({ id }: SourceRow): MediaObjectRef {
  return { bucket: "media-private", key: `incoming/${id}` };
}

/** Random, so that two finalize requests at once never write to the same key. */
function privateKey({ id, mediaId, role }: SourceRow): string {
  const folder = role === "original" ? "originals" : "masters";
  return `${folder}/${mediaId}/${id}-${randomBytes(6).toString("hex")}`;
}
