import { IMAGE_WIDTHS, MEDIA_LIMITS } from "@knopagift/contracts";
import sharp from "sharp";
import { thumbHashToAverageRGBA } from "thumbhash";
import { afterEach, describe, expect, it } from "vitest";
import {
  BLUE,
  RED,
  cutOutPng,
  jpegWithMetadata,
  redOverBlue,
  texturedPng,
} from "../../test/support/image-samples";
import {
  DEFAULT_AVIF_EFFORT,
  ProcessedImage,
  commonSize,
  configureImageProcessing,
  contentHash,
  frameOutputs,
  measureImage,
  photoOutputs,
  type ImageOutput,
} from "./image-pipeline";

/** The outputs under test only: encoding every width would make the tests slow. */
async function render(source: Buffer, pick: (output: ImageOutput) => boolean) {
  const size = await measureImage(source);
  const image = await ProcessedImage.decode(source, size);
  const outputs = photoOutputs(size, { og: true }).filter(pick);
  const files = await Promise.all(
    outputs.map(async (output) => ({ output, data: await image.encode(output) })),
  );
  return { size, image, files };
}

const smallest = ({ kind, width }: ImageOutput) => kind === "og" || width === 320;

async function pixelAt(data: Buffer, x: number, y: number): Promise<number[]> {
  const { data: raw, info } = await sharp(data)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const offset = (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) * 4;
  return [...raw.subarray(offset, offset + 4)];
}

function expectColor(pixel: number[], hex: string): void {
  const expected = [1, 3, 5].map((start) => parseInt(hex.slice(start, start + 2), 16));
  expected.forEach((value, index) => {
    expect(Math.abs((pixel[index] ?? -1000) - value), `${pixel.join()} is ${hex}`).toBeLessThan(16);
  });
}

describe("the image pipeline", () => {
  it("removes all metadata, GPS coordinates included", async () => {
    const source = await jpegWithMetadata(1200, 1200);
    const before = await sharp(source).metadata();
    for (const name of ["exif", "xmp", "iptc", "icc"] as const) {
      expect(before[name], `the sample has ${name}`).toBeDefined();
    }
    const { files } = await render(source, smallest);
    expect(files.map(({ output }) => output.format).sort()).toEqual(["avif", "jpeg", "webp"]);
    for (const { data } of files) {
      const after = await sharp(data).metadata();
      expect(after).toMatchObject({ space: "srgb" });
      for (const name of ["exif", "xmp", "iptc", "icc", "orientation"] as const) {
        expect(after[name], name).toBeUndefined();
      }
      expect(data.includes("secret-")).toBe(false);
    }
  });

  it("converts the colours of a wide profile to sRGB", async () => {
    const background = "#40c040";
    const source = await sharp({ create: { width: 1200, height: 1200, channels: 3, background } })
      .withIccProfile("p3")
      .png()
      .toBuffer();
    // The numbers in the file are others: they mean this green only together with the profile.
    const stored = await sharp(source, { ignoreIcc: true }).raw().toBuffer();
    expect(Math.abs((stored[0] ?? 0) - 0x40)).toBeGreaterThan(20);
    const { files } = await render(source, smallest);
    for (const { data } of files) expectColor(await pixelAt(data, 0.5, 0.5), background);
  });

  it("keeps transparency in AVIF and WebP and puts the link preview on white", async () => {
    const { files, image } = await render(await cutOutPng(1200), smallest);
    for (const { output, data } of files) {
      const { hasAlpha } = await sharp(data).metadata();
      const [corner, centre] = [await pixelAt(data, 0.02, 0.02), await pixelAt(data, 0.5, 0.5)];
      expectColor(centre, RED);
      expect(centre[3]).toBe(255);
      expect(hasAlpha).toBe(output.kind === "image");
      if (output.kind === "image") expect(corner[3]).toBe(0);
      else expectColor(corner, "#ffffff");
    }
    expect((await image.placeholder()).dominantColor).toBe(RED);
  });

  it("turns a portrait photo with an orientation tag upright", async () => {
    // Orientation 6: the camera stored it lying on its side, turned 90° counter-clockwise.
    const lying = await redOverBlue(1200, 1600).rotate(0).png().toBuffer();
    const source = await sharp(lying)
      .rotate(-90)
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect(await sharp(source).metadata()).toMatchObject({ width: 1600, height: 1200 });
    const { size, files } = await render(source, smallest);
    expect(size).toEqual({ width: 1200, height: 1600 });
    for (const { data } of files) {
      expectColor(await pixelAt(data, 0.5, 0.1), RED);
      expectColor(await pixelAt(data, 0.5, 0.9), BLUE);
    }
  });

  it("shows the whole photo in the link preview", async () => {
    const { files } = await render(
      await redOverBlue(1200, 2400).jpeg().toBuffer(),
      ({ kind }) => kind === "og",
    );
    const data = files[0]?.data ?? Buffer.alloc(0);
    expect(await sharp(data).metadata()).toMatchObject({ width: 1200, height: 630 });
    expectColor(await pixelAt(data, 0.5, 0.02), RED);
    expectColor(await pixelAt(data, 0.5, 0.98), BLUE);
    expectColor(await pixelAt(data, 0.05, 0.5), "#ffffff");
  });

  it("makes files of exactly the planned size", async () => {
    const { files } = await render(
      await redOverBlue(1207, 1613).jpeg().toBuffer(),
      ({ format }) => format === "webp",
    );
    expect(files.map(({ output }) => output.width)).toEqual([320, 480, 640, 960]);
    for (const { output, data } of files) {
      const { width, height } = await sharp(data).metadata();
      expect({ width, height }).toEqual({ width: output.width, height: output.height });
    }
  });

  it("reads grey and 16-bit pictures", async () => {
    // In two steps: sharp would turn grey first and draw the red half after that.
    const colour = await redOverBlue(1200, 1200).png().toBuffer();
    const grey = await sharp(colour).removeAlpha().toColourspace("b-w").png().toBuffer();
    expect(await sharp(grey).metadata()).toMatchObject({ space: "b-w", channels: 1 });
    const deep = await redOverBlue(1200, 1200).toColourspace("rgb16").png().toBuffer();
    expect(await sharp(deep).metadata()).toMatchObject({ depth: "ushort" });
    for (const [source, top] of [
      [grey, undefined],
      [deep, RED],
    ] as const) {
      const { files, image } = await render(source, smallest);
      expect(files).toHaveLength(3);
      for (const { output, data } of files) {
        if (output.kind === "og") continue;
        const pixel = await pixelAt(data, 0.5, 0.2);
        if (top) expectColor(pixel, top);
        else
          expect(Math.max(...pixel.slice(0, 3)) - Math.min(...pixel.slice(0, 3))).toBeLessThan(4);
      }
      expect((await image.placeholder()).dominantColor).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("describes a photo with its dominant colour and a ThumbHash", async () => {
    const image = redOverBlue(1200, 1200).composite([
      {
        input: { create: { width: 1200, height: 800, channels: 3, background: RED } },
        top: 0,
        left: 0,
      },
    ]);
    const { image: processed } = await render(await image.png().toBuffer(), () => false);
    const { dominantColor, thumbHash } = await processed.placeholder();
    expect(dominantColor).toBe(RED);
    const average = thumbHashToAverageRGBA(Buffer.from(thumbHash, "base64"));
    expect(average.r).toBeGreaterThan(average.b);
  });
});

describe("the planned files", () => {
  it.each([
    [1200, [320, 480, 640, 960]],
    [1280, [320, 480, 640, 960, 1280]],
    [4096, [...IMAGE_WIDTHS]],
  ])("of a photo %i wide are never wider than it", (width, expected) => {
    const outputs = photoOutputs({ width, height: 1200 }, { og: false });
    for (const format of ["avif", "webp"]) {
      expect(outputs.filter((o) => o.format === format).map((o) => o.width)).toEqual(expected);
    }
    expect(outputs).toHaveLength(expected.length * 2);
  });

  it("leave out sizes too tall for the encoders", () => {
    const outputs = photoOutputs({ width: 1200, height: 21_000 }, { og: false });
    expect(outputs.at(-1)).toMatchObject({ width: 640, height: 11_200 });
  });

  it("of a 360° frame are six at most", () => {
    expect(frameOutputs({ width: 4096, height: 4096 }).map(({ suffix }) => suffix)).toEqual(
      ["640", "960", "1280"].flatMap((width) => [`${width}.avif`, `${width}.webp`]),
    );
  });
});

describe("the frames of a 360° set", () => {
  it("are cropped around the centre to a size that fits them all", async () => {
    const size = commonSize([
      { width: 1600, height: 1200 },
      { width: 1500, height: 1300 },
    ]);
    expect(size).toEqual({ width: 1500, height: 1200 });
    const image = await ProcessedImage.decode(
      await redOverBlue(1500, 1300).jpeg().toBuffer(),
      size,
    );
    const [output] = frameOutputs(size);
    if (!output) throw new Error("No output");
    const { width, height } = await sharp(await image.encode(output)).metadata();
    expect({ width, height }).toEqual({ width: 640, height: 512 });
  });
});

describe("refused photos", () => {
  it("are too small on their short side", async () => {
    const source = await redOverBlue(1600, MEDIA_LIMITS.minImageSide - 1)
      .jpeg()
      .toBuffer();
    await expect(measureImage(source)).rejects.toMatchObject({
      name: "PermanentJobError",
      code: "image_too_small",
    });
  });

  it("have too many pixels, without decoding them", async () => {
    const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: RED } })
      .png()
      .toBuffer();
    // Only the header says 20,000 × 20,000, like in a decompression bomb.
    png.writeUInt32BE(20_000, 16);
    png.writeUInt32BE(20_000, 20);
    await expect(measureImage(png)).rejects.toMatchObject({ code: "image_too_many_pixels" });
  });

  it("are damaged or incomplete", async () => {
    await expect(measureImage(Buffer.from("not a photo"))).rejects.toMatchObject({
      code: "image_unreadable",
    });
    for (const format of ["jpeg", "png", "webp", "avif"] as const) {
      const whole = await redOverBlue(1200, 1200).toFormat(format).toBuffer();
      const half = whole.subarray(0, Math.floor(whole.length / 2));
      const decoded = async () => ProcessedImage.decode(half, await measureImage(half));
      await expect(decoded(), format).rejects.toMatchObject({ code: "image_unreadable" });
    }
  });
});

describe("the content hash", () => {
  afterEach(() => configureImageProcessing({ threads: 1, avifEffort: DEFAULT_AVIF_EFFORT }));

  it("changes with the AVIF effort, which also changes the file", async () => {
    // Not a flat picture: every effort may encode that to the same bytes.
    const source = await texturedPng(1200);
    const withEffort = async (avifEffort: number) => {
      configureImageProcessing({ threads: 1, avifEffort });
      const { files } = await render(source, ({ suffix }) => suffix === "320.avif");
      return { hash: contentHash(source, 1), data: files[0]?.data };
    };
    const [fast, slow] = [await withEffort(0), await withEffort(5)];
    expect(fast.hash).not.toBe(slow.hash);
    expect(fast.data?.equals(slow.data ?? Buffer.alloc(0))).toBe(false);
  });

  it("changes with the photo and the context only", () => {
    const [a, b] = [Buffer.from("a"), Buffer.from("b")];
    expect(contentHash(a, 1)).toBe(contentHash(Buffer.from("a"), 1));
    expect(contentHash(a, 1)).toMatch(/^[0-9a-f]{16}$/);
    expect(new Set([contentHash(a, 1), contentHash(b, 1), contentHash(a, 2)]).size).toBe(3);
  });
});
