import { describe, expect, it } from "vitest";
import { CreateMediaUploadRequestSchema, MEDIA_LIMITS } from "./media.js";

const productId = "0193f7a0-0000-7000-8000-000000000001";
const file = { contentType: "image/jpeg", size: 1000 };

describe("CreateMediaUploadRequestSchema", () => {
  it("requires a provenance", () => {
    const request = { type: "image", productId, file };
    expect(CreateMediaUploadRequestSchema.safeParse(request).success).toBe(false);
    expect(
      CreateMediaUploadRequestSchema.safeParse({ ...request, provenance: "photo" }).success,
    ).toBe(true);
  });

  it.each([
    [MEDIA_LIMITS.minSpinFrames - 1, false],
    [MEDIA_LIMITS.minSpinFrames, true],
    [MEDIA_LIMITS.maxSpinFrames, true],
    [MEDIA_LIMITS.maxSpinFrames + 1, false],
  ])("takes a 360° set of %i frames: %s", (count, valid) => {
    const files = Array.from({ length: count }, () => file);
    const request = { type: "spin", productId, provenance: "photo", files };
    expect(CreateMediaUploadRequestSchema.safeParse(request).success).toBe(valid);
  });
});
